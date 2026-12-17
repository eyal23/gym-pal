#!/usr/bin/env node
// Strong CSV -> Gym Pal SQL.
//
// Reads a Strong export (Settings > Export data in the Strong app) and writes a SQL file
// that inserts the history into Gym Pal. Re-running is safe: every row gets a stable id
// derived from the CSV, and inserts use ON CONFLICT DO NOTHING.
//
// Usage:
//   node scripts/strong-import/import.mjs strong.csv --user <auth user uuid> --tz Asia/Jerusalem [--unit kg|lbs] [--out import.sql]
//   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f import.sql
//
// Handles both the older comma-separated export (Date,Workout Name,Duration,...,Weight,Reps,...)
// and the newer semicolon-separated one (Workout #;Date;...;Weight (kg);...;Seconds;...).

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// Same namespace as the built-in exercise seed, so names map to the same ids.
export const EXERCISE_NS = '6f1c1c39-7a37-4d2b-9a55-0b8b4a3f2d10';
// Separate namespace for imported rows.
const IMPORT_NS = 'b0d7c1e4-2a8f-4f3e-9c61-5e2d7a9b8c13';

// Strong names that differ from our built-in names.
const STRONG_ALIASES = { 'tuck front': 'Tuck Front Lever' };
// Weight on these is assistance, stored as negative load.
const ASSISTED = /assisted|(pull|chin)[ -]?up \(band\)/i;

const LBS_TO_KG = 0.45359237;
const MILES_TO_M = 1609.344;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function uuidv5(name, namespace) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest();
  const b = hash.subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  const [header, ...body] = rows;
  return { header: header.map((h) => h.trim()), rows: body };
}

function num(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (s === '') return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// "1h 5m", "45m", "1h", "50s" or plain seconds -> seconds
export function parseDuration(s) {
  if (s == null || String(s).trim() === '') return null;
  s = String(s).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  let total = 0, matched = false;
  for (const [, n, unit] of s.matchAll(/(\d+)\s*([hms])/g)) {
    matched = true;
    total += Number(n) * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1);
  }
  return matched ? total : null;
}

// Strong's Set Order column: 1,2,3... or W (warm-up), D (drop), F (failure), or "Rest Timer".
export function parseSetOrder(s) {
  s = String(s ?? '').trim();
  if (/rest/i.test(s)) return null;
  if (/^w/i.test(s)) return 'warmup';
  if (/^d/i.test(s)) return 'drop';
  if (/^f/i.test(s)) return 'failure';
  return 'normal';
}

const q = (s) => (s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
const n = (v) => (v == null ? 'null' : String(v));
const round2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

function columnFinder(header) {
  const lower = header.map((h) => h.toLowerCase());
  return (...names) => {
    for (const name of names) {
      const i = lower.findIndex((h) => h === name || h.startsWith(name + ' ('));
      if (i !== -1) return i;
    }
    return -1;
  };
}

function unitOf(header, idx) {
  if (idx === -1) return null;
  const m = header[idx].match(/\(([^)]+)\)/);
  return m ? m[1].toLowerCase() : null;
}

/**
 * @param {string} csvText
 * @param {{ userId: string, tz: string, unit?: 'kg'|'lbs', builtins: string[] }} opts
 */
export function convert(csvText, opts) {
  const { header, rows } = parseCsv(csvText);
  const col = columnFinder(header);
  const c = {
    date: col('date'),
    workout: col('workout name'),
    duration: col('duration'),
    exercise: col('exercise name'),
    order: col('set order'),
    weight: col('weight'),
    reps: col('reps'),
    distance: col('distance'),
    seconds: col('seconds'),
    notes: col('notes'),
    workoutNotes: col('workout notes'),
    rpe: col('rpe'),
  };
  for (const k of ['date', 'workout', 'exercise', 'order']) {
    if (c[k] === -1) throw new Error(`Missing column "${k}" in Strong CSV header: ${header.join(', ')}`);
  }

  const weightUnit = unitOf(header, c.weight) || opts.unit || 'kg';
  const toKg = /lb/.test(weightUnit) ? LBS_TO_KG : 1;
  const distUnit = unitOf(header, c.distance) || 'km';
  const toMetres = /mile|mi\b/.test(distUnit) ? MILES_TO_M : /^m(eters|etres)?$/.test(distUnit) ? 1 : 1000;

  const builtinByName = new Map(opts.builtins.map((name) => [name.toLowerCase(), uuidv5(name, EXERCISE_NS)]));
  const customs = new Map(); // lower name -> {id, name}

  const workouts = new Map(); // key -> workout
  for (const r of rows) {
    const get = (i) => (i === -1 ? '' : (r[i] ?? '').trim());
    const setType = parseSetOrder(get(c.order));
    if (setType === null) continue; // rest timer rows
    const date = get(c.date);
    const wname = get(c.workout) || 'Workout';
    const key = `${date}|${wname}`;
    let w = workouts.get(key);
    if (!w) {
      w = {
        key,
        id: uuidv5(`${opts.userId}|workout|${key}`, IMPORT_NS),
        name: wname,
        date,
        durationS: parseDuration(get(c.duration)),
        notes: get(c.workoutNotes) || null,
        exercises: [],
      };
      workouts.set(key, w);
    }
    const exName = get(c.exercise);
    const alias = STRONG_ALIASES[exName.toLowerCase()];
    let exId = builtinByName.get((alias ?? exName).toLowerCase());
    if (!exId) {
      const lk = exName.toLowerCase();
      if (!customs.has(lk)) customs.set(lk, { id: uuidv5(`${opts.userId}|exercise|${lk}`, IMPORT_NS), name: exName });
      exId = customs.get(lk).id;
    }
    let we = w.exercises[w.exercises.length - 1];
    if (!we || we.exerciseName !== exName) {
      const position = w.exercises.length + 1;
      we = {
        id: uuidv5(`${w.id}|${position}`, IMPORT_NS),
        exerciseId: exId,
        exerciseName: exName,
        position,
        notes: null,
        sets: [],
      };
      w.exercises.push(we);
    }
    const note = get(c.notes);
    if (note && !(we.notes || '').includes(note)) we.notes = we.notes ? `${we.notes}\n${note}` : note;

    const reps = num(get(c.reps)) || null; // Strong writes 0 for "not used"
    let weight = num(get(c.weight));
    if (weight === 0 && reps == null) weight = null;
    if (weight != null) weight = round2(weight * toKg);
    if (weight && ASSISTED.test(exName)) weight = -Math.abs(weight); // assistance = negative load
    const dist = num(get(c.distance));
    const rpe = num(get(c.rpe));
    const position = we.sets.length + 1;
    we.sets.push({
      id: uuidv5(`${we.id}|${position}`, IMPORT_NS),
      position,
      setType,
      weightKg: weight,
      reps,
      seconds: num(get(c.seconds)) || null,
      metres: dist ? round2(dist * toMetres) : null,
      rpe: rpe && rpe >= 1 && rpe <= 10 ? rpe : null,
    });
  }

  return { workouts: [...workouts.values()], customs: [...customs.values()], weightUnit };
}

export function toSql(result, { userId, tz }) {
  const out = [];
  // --user auto: for pasting into the Supabase SQL editor. The single app user is looked up
  // at run time and every row uses public.current_owner().
  const auto = userId === 'auto';
  const uid = auto ? 'public.current_owner()' : `'${userId}'`;
  const ts = (d) => `(${q(d)}::timestamp at time zone ${q(tz)})`;
  out.push('-- Generated by scripts/strong-import/import.mjs. Safe to run more than once.');
  out.push('begin;');
  if (auto) {
    out.push(`select set_config('gympal.owner_id', (select id::text from auth.users order by created_at limit 1), true);`);
    out.push(`do $$ begin if public.current_owner() is null then raise exception 'Create your user first (Authentication > Users)'; end if; end $$;`);
  } else out.push(`set local gympal.owner_id = ${q(userId)};`);
  if (result.customs.length) {
    out.push('\n-- Exercises not in the built-in library. Check their muscles in the app afterwards.');
    out.push('insert into public.exercises (id, user_id, name, primary_muscle, notes, strong_name) values');
    out.push(
      result.customs
        .map((e) => `  (${q(e.id)}, ${uid}, ${q(e.name)}, 'full_body', 'Imported from Strong: set the muscles', ${q(e.name)})`)
        .join(',\n') + '\non conflict do nothing;'
    );
  }
  for (const w of result.workouts) {
    const start = ts(w.date);
    const finish = w.durationS ? `${start} + interval '${w.durationS} seconds'` : 'null';
    out.push(`\n-- ${w.date} ${w.name}`);
    out.push(
      `insert into public.workouts (id, user_id, name, started_at, finished_at, notes, imported_from, import_key) values ` +
        `(${q(w.id)}, ${uid}, ${q(w.name)}, ${start}, ${finish}, ${q(w.notes)}, 'strong', ${q(w.key)}) on conflict do nothing;`
    );
    if (!w.exercises.length) continue;
    out.push('insert into public.workout_exercises (id, user_id, workout_id, exercise_id, position, notes) values');
    out.push(
      w.exercises.map((e) => `  (${q(e.id)}, ${uid}, ${q(w.id)}, ${q(e.exerciseId)}, ${e.position}, ${q(e.notes)})`).join(',\n') +
        '\non conflict do nothing;'
    );
    const sets = w.exercises.flatMap((e) => e.sets.map((s) => ({ ...s, weId: e.id })));
    if (!sets.length) continue;
    out.push('insert into public.sets (id, user_id, workout_exercise_id, position, set_type, weight_kg, reps, seconds, metres, rpe, completed_at) values');
    out.push(
      sets
        .map(
          (s) =>
            `  (${q(s.id)}, ${uid}, ${q(s.weId)}, ${s.position}, '${s.setType}', ${n(s.weightKg)}, ${n(s.reps)}, ${n(s.seconds)}, ${n(s.metres)}, ${n(s.rpe)}, ${finish === 'null' ? start : finish})`
        )
        .join(',\n') + '\non conflict do nothing;'
    );
  }
  out.push('\ncommit;');
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'dry-run') args.dryRun = true;
      else args[key] = argv[++i];
    } else args._.push(a);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const file = args._[0];
  if (!file || !args.user) {
    console.error('Usage: import.mjs <strong.csv> --user <uuid> [--tz Europe/London] [--unit kg|lbs] [--out import.sql] [--dry-run]');
    process.exit(1);
  }
  const tz = args.tz || 'UTC';
  const builtins = JSON.parse(readFileSync(join(here, '..', 'exercises.json'), 'utf8')).map((r) => r[0]);
  const result = convert(readFileSync(file, 'utf8'), { userId: args.user, tz, unit: args.unit, builtins });

  const setCount = result.workouts.reduce((a, w) => a + w.exercises.reduce((b, e) => b + e.sets.length, 0), 0);
  const dates = result.workouts.map((w) => w.date).sort();
  console.error(`Workouts: ${result.workouts.length} (${dates[0] ?? '-'} to ${dates.at(-1) ?? '-'})`);
  console.error(`Sets: ${setCount}   Weight unit in file: ${result.weightUnit}   Time zone: ${tz}`);
  console.error(`Exercises not in the built-in library (${result.customs.length}): ${result.customs.map((e) => e.name).join(', ') || 'none'}`);
  if (args.dryRun) return;

  const sql = toSql(result, { userId: args.user, tz });
  if (args.out) {
    writeFileSync(args.out, sql);
    console.error(`Wrote ${args.out}`);
  } else process.stdout.write(sql);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
