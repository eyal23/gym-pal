// Import workout history from a Strong or Hevy CSV export, straight into the phone's copy.
// Sync then uploads it. Re-importing the same file is safe: workouts already imported
// (same import_key) are skipped. Keys for Strong match scripts/strong-import, so history
// loaded by that script isn't duplicated.
import type { SQLiteDatabase } from 'expo-sqlite';

import { getDb, insertRow, notifyChange } from './db';

export type Source = 'strong' | 'hevy';

type ISet = { type: string; weight: number | null; reps: number | null; seconds: number | null; metres: number | null; rpe: number | null };
type IExercise = { name: string; notes: string | null; superset: string | null; sets: ISet[] };
export type IWorkout = { key: string; name: string; start: Date; end: Date | null; notes: string | null; exercises: IExercise[] };
export type Parsed = { source: Source; workouts: IWorkout[]; weightUnit: string };

const LBS = 0.45359237;
const MILE = 1609.344;
const ASSISTED = /assisted|(pull|chin)[ -]?up \(band\)/i;

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  text = text.replace(/^\uFEFF/, '');
  const nl = text.indexOf('\n');
  const first = nl === -1 ? text : text.slice(0, nl);
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  const [header = [], ...body] = rows;
  return { header: header.map((h) => h.trim()), rows: body };
}

const num = (s: string | undefined) => {
  if (s == null || s.trim() === '') return null;
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const r2 = (v: number) => Math.round(v * 100) / 100;

function finder(header: string[]) {
  const lower = header.map((h) => h.toLowerCase());
  return (...names: string[]) => {
    for (const n of names) {
      const i = lower.findIndex((h) => h === n || h.startsWith(n + ' ('));
      if (i !== -1) return i;
    }
    return -1;
  };
}
const unitOf = (header: string[], i: number) => (i === -1 ? null : (header[i].match(/\(([^)]+)\)/)?.[1].toLowerCase() ?? null));

// "2026-11-01 10:00:00" (Strong) or "6 Dec 2024, 09:15" (Hevy) or ISO; read as local time.
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseDate(s: string): Date | null {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  m = s.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m && MONTHS[m[2].toLowerCase()] != null) return new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5], +(m[6] ?? 0));
  m = s.match(/^([A-Za-z]{3})[a-z]* (\d{1,2}),? (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m && MONTHS[m[1].toLowerCase()] != null) return new Date(+m[3], MONTHS[m[1].toLowerCase()], +m[2], +m[4], +m[5], +(m[6] ?? 0));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseDuration(s: string): number | null {
  if (!s.trim()) return null;
  if (/^\d+(\.\d+)?$/.test(s.trim())) return Math.round(Number(s));
  let t = 0;
  let hit = false;
  for (const [, n, u] of s.matchAll(/(\d+)\s*([hms])/g)) {
    hit = true;
    t += Number(n) * (u === 'h' ? 3600 : u === 'm' ? 60 : 1);
  }
  return hit ? t : null;
}

export function detectSource(header: string[]): Source | null {
  const h = header.map((x) => x.toLowerCase());
  if (h.includes('exercise_title') && h.includes('start_time')) return 'hevy';
  if (h.includes('exercise name') && h.includes('set order')) return 'strong';
  return null;
}

// ---------------------------------------------------------------------------
// Strong
// ---------------------------------------------------------------------------
function parseStrong(header: string[], rows: string[][], unit: 'kg' | 'lbs'): Parsed {
  const col = finder(header);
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
    wnotes: col('workout notes'),
    rpe: col('rpe'),
  };
  const wu = unitOf(header, c.weight) ?? unit;
  const toKg = /lb/.test(wu) ? LBS : 1;
  const du = unitOf(header, c.distance) ?? 'km';
  const toM = /mile|mi\b/.test(du) ? MILE : /^m(eters|etres)?$/.test(du) ? 1 : 1000;
  const map = new Map<string, IWorkout>();
  for (const r of rows) {
    const get = (i: number) => (i === -1 ? '' : (r[i] ?? '').trim());
    const order = get(c.order);
    if (/rest/i.test(order)) continue;
    const type = /^w/i.test(order) ? 'warmup' : /^d/i.test(order) ? 'drop' : /^f/i.test(order) ? 'failure' : 'normal';
    const date = get(c.date);
    const name = get(c.workout) || 'Workout';
    const key = `${date}|${name}`;
    let w = map.get(key);
    if (!w) {
      const start = parseDate(date);
      if (!start) continue;
      const dur = parseDuration(get(c.duration));
      w = { key, name, start, end: dur ? new Date(start.getTime() + dur * 1000) : null, notes: get(c.wnotes) || null, exercises: [] };
      map.set(key, w);
    }
    const exName = get(c.exercise);
    let ex = w.exercises[w.exercises.length - 1];
    if (!ex || ex.name !== exName) w.exercises.push((ex = { name: exName, notes: null, superset: null, sets: [] }));
    const note = get(c.notes);
    if (note && !(ex.notes ?? '').includes(note)) ex.notes = ex.notes ? `${ex.notes}\n${note}` : note;
    const reps = num(get(c.reps)) || null;
    let weight = num(get(c.weight));
    if (weight === 0 && reps == null) weight = null;
    if (weight != null) weight = r2(weight * toKg);
    if (weight && ASSISTED.test(exName)) weight = -Math.abs(weight);
    const dist = num(get(c.distance));
    const rpe = num(get(c.rpe));
    ex.sets.push({ type, weight, reps, seconds: num(get(c.seconds)) || null, metres: dist ? r2(dist * toM) : null, rpe: rpe && rpe >= 1 && rpe <= 10 ? rpe : null });
  }
  return { source: 'strong', workouts: [...map.values()], weightUnit: wu };
}

// ---------------------------------------------------------------------------
// Hevy: one row per set; columns title, start_time, end_time, description, exercise_title,
// superset_id, exercise_notes, set_index, set_type, weight_kg|weight_lbs, reps,
// distance_km|distance_miles, duration_seconds, rpe
// ---------------------------------------------------------------------------
function parseHevy(header: string[], rows: string[][]): Parsed {
  const h = header.map((x) => x.toLowerCase());
  const at = (n: string) => h.indexOf(n);
  const c = {
    title: at('title'),
    start: at('start_time'),
    end: at('end_time'),
    desc: at('description'),
    ex: at('exercise_title'),
    ss: at('superset_id'),
    exNotes: at('exercise_notes'),
    type: at('set_type'),
    kg: at('weight_kg'),
    lbs: at('weight_lbs'),
    reps: at('reps'),
    km: at('distance_km'),
    mi: at('distance_miles'),
    secs: at('duration_seconds'),
    rpe: at('rpe'),
  };
  const map = new Map<string, IWorkout>();
  for (const r of rows) {
    const get = (i: number) => (i === -1 ? '' : (r[i] ?? '').trim());
    const startS = get(c.start);
    const name = get(c.title) || 'Workout';
    const key = `hevy|${startS}|${name}`;
    let w = map.get(key);
    if (!w) {
      const start = parseDate(startS);
      if (!start) continue;
      w = { key, name, start, end: parseDate(get(c.end)), notes: get(c.desc) || null, exercises: [] };
      map.set(key, w);
    }
    const exName = get(c.ex);
    const ss = get(c.ss) || null;
    let ex = w.exercises[w.exercises.length - 1];
    if (!ex || ex.name !== exName) w.exercises.push((ex = { name: exName, notes: get(c.exNotes) || null, superset: ss, sets: [] }));
    const t = get(c.type).toLowerCase();
    const type = t.startsWith('warm') ? 'warmup' : t.startsWith('drop') ? 'drop' : t.startsWith('fail') ? 'failure' : 'normal';
    let weight = c.kg !== -1 ? num(get(c.kg)) : num(get(c.lbs)) != null ? r2(num(get(c.lbs))! * LBS) : null;
    const reps = num(get(c.reps));
    if (weight === 0 && reps == null) weight = null;
    if (weight && ASSISTED.test(exName)) weight = -Math.abs(weight);
    const km = num(get(c.km));
    const mi = num(get(c.mi));
    const rpe = num(get(c.rpe));
    ex.sets.push({
      type,
      weight,
      reps: reps ?? null,
      seconds: num(get(c.secs)) || null,
      metres: km ? r2(km * 1000) : mi ? r2(mi * MILE) : null,
      rpe: rpe && rpe >= 1 && rpe <= 10 ? rpe : null,
    });
  }
  return { source: 'hevy', workouts: [...map.values()], weightUnit: c.kg !== -1 ? 'kg' : 'lbs' };
}

export function parseExport(text: string, unit: 'kg' | 'lbs' = 'kg'): Parsed {
  const { header, rows } = parseCsv(text);
  const src = detectSource(header);
  if (!src) throw new Error("This doesn't look like a Strong or Hevy export. Pick the .csv file the app exported.");
  const p = src === 'strong' ? parseStrong(header, rows, unit) : parseHevy(header, rows);
  p.workouts.sort((a, b) => a.start.getTime() - b.start.getTime());
  return p;
}

export function strongHasUnit(text: string) {
  const { header } = parseCsv(text.slice(0, 2000));
  return header.some((h) => /^weight \(/i.test(h));
}

// ---------------------------------------------------------------------------
// Plan and apply
// ---------------------------------------------------------------------------
export type ImportPlan = {
  parsed: Parsed;
  fresh: IWorkout[];
  alreadyImported: number;
  sets: number;
  newExercises: string[];
  first: Date | null;
  last: Date | null;
};

async function exerciseIndex(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<{ id: string; name: string; strong_name: string | null; user_id: string | null }>(
    'SELECT id, name, strong_name, user_id FROM exercises WHERE deleted_at IS NULL'
  );
  const m = new Map<string, string>();
  // Built-ins first, then the user's own exercises win on a name clash.
  for (const r of [...rows.filter((x) => !x.user_id), ...rows.filter((x) => x.user_id)]) {
    m.set(r.name.toLowerCase(), r.id);
    if (r.strong_name) m.set(r.strong_name.toLowerCase(), r.id);
  }
  return m;
}

export async function planImport(parsed: Parsed): Promise<ImportPlan> {
  const db = getDb();
  const keys = new Set(
    (await db.getAllAsync<{ import_key: string }>('SELECT import_key FROM workouts WHERE import_key IS NOT NULL AND deleted_at IS NULL')).map((r) => r.import_key)
  );
  const fresh = parsed.workouts.filter((w) => !keys.has(w.key));
  const idx = await exerciseIndex(db);
  const newExercises = [...new Set(fresh.flatMap((w) => w.exercises.map((e) => e.name)))].filter((n) => !idx.has(n.toLowerCase()));
  return {
    parsed,
    fresh,
    alreadyImported: parsed.workouts.length - fresh.length,
    sets: fresh.reduce((a, w) => a + w.exercises.reduce((b, e) => b + e.sets.length, 0), 0),
    newExercises,
    first: fresh[0]?.start ?? null,
    last: fresh[fresh.length - 1]?.start ?? null,
  };
}

export async function applyImport(plan: ImportPlan, onProgress?: (done: number, total: number) => void) {
  const db = getDb();
  const idx = await exerciseIndex(db);
  for (const name of plan.newExercises) {
    const id = await insertRow(
      'exercises',
      {
        name,
        equipment: 'other',
        primary_muscle: 'full_body',
        secondary_muscles: '[]',
        tracking_type: 'weight_reps',
        uses_bodyweight: 0,
        archived: 0,
        created_by: 'user',
        strong_name: plan.parsed.source === 'strong' ? name : null,
        notes: `Imported from ${plan.parsed.source === 'strong' ? 'Strong' : 'Hevy'}: set its muscles so weekly sets count right`,
      },
      false
    );
    idx.set(name.toLowerCase(), id);
  }
  let done = 0;
  for (const w of plan.fresh) {
    await db.withTransactionAsync(async () => {
      const start = w.start.toISOString();
      const end = (w.end && w.end > w.start ? w.end : w.start).toISOString();
      const wid = await insertRow(
        'workouts',
        { name: w.name, started_at: start, finished_at: end, notes: w.notes, imported_from: plan.parsed.source, import_key: w.key },
        false
      );
      const groups = new Map<string, number>();
      let pos = 1;
      for (const e of w.exercises) {
        let group: number | null = null;
        if (e.superset) {
          if (!groups.has(e.superset)) groups.set(e.superset, groups.size + 1);
          group = groups.get(e.superset)!;
        }
        const weId = await insertRow(
          'workout_exercises',
          { workout_id: wid, exercise_id: idx.get(e.name.toLowerCase()), position: pos++, superset_group: group, notes: e.notes },
          false
        );
        let sp = 1;
        for (const s of e.sets)
          await insertRow(
            'sets',
            { workout_exercise_id: weId, position: sp++, set_type: s.type, weight_kg: s.weight, reps: s.reps, seconds: s.seconds, metres: s.metres, rpe: s.rpe, completed_at: end },
            false
          );
      }
    });
    done++;
    if (done % 10 === 0 || done === plan.fresh.length) onProgress?.(done, plan.fresh.length);
  }
  notifyChange();
}
