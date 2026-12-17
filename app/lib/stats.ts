// Local mirror of the server's stats views (set_facts, personal_records, weekly_muscle_volume),
// computed on the phone from the SQLite copy so they work offline.
import type { SQLiteDatabase } from 'expo-sqlite';

import { localDate, weekStart } from './format';

export type Fact = {
  set_id: string;
  workout_id: string;
  workout_exercise_id: string;
  started_at: string;
  exercise_id: string;
  primary_muscle: string;
  secondary_muscles: string[];
  uses_bodyweight: boolean;
  tracking_type: string;
  position: number;
  set_type: string;
  weight_kg: number | null;
  reps: number | null;
  seconds: number | null;
  rpe: number | null;
  load: number | null; // weight incl. body weight where the exercise uses it
};

// Completed working sets (warm-ups excluded), oldest first.
export async function loadFacts(db: SQLiteDatabase, opts: { exerciseId?: string; sinceIso?: string } = {}): Promise<Fact[]> {
  const where: string[] = [];
  const params: string[] = [];
  if (opts.exerciseId) {
    where.push('we.exercise_id = ?');
    params.push(opts.exerciseId);
  }
  if (opts.sinceIso) {
    where.push('w.started_at >= ?');
    params.push(opts.sinceIso);
  }
  const rows = await db.getAllAsync<any>(
    `SELECT s.id AS set_id, w.id AS workout_id, we.id AS workout_exercise_id, w.started_at, e.id AS exercise_id,
            e.primary_muscle, e.secondary_muscles, e.uses_bodyweight, e.tracking_type, s.position, s.set_type,
            s.weight_kg, s.reps, s.seconds, s.rpe,
            CASE WHEN e.uses_bodyweight = 1 THEN COALESCE(
              (SELECT b.weight_kg FROM body_weights b WHERE b.deleted_at IS NULL AND b.measured_on <= substr(w.started_at, 1, 10) ORDER BY b.measured_on DESC LIMIT 1),
              (SELECT b.weight_kg FROM body_weights b WHERE b.deleted_at IS NULL ORDER BY b.measured_on ASC LIMIT 1)) END AS bw
       FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id AND we.deleted_at IS NULL
       JOIN workouts w ON w.id = we.workout_id AND w.deleted_at IS NULL
       JOIN exercises e ON e.id = we.exercise_id
       WHERE s.deleted_at IS NULL AND s.completed_at IS NOT NULL AND s.set_type <> 'warmup'
       ${where.length ? 'AND ' + where.join(' AND ') : ''}
       ORDER BY w.started_at, we.position, s.position`,
    ...params
  );
  return rows.map((r) => ({
    ...r,
    uses_bodyweight: !!r.uses_bodyweight,
    secondary_muscles: r.secondary_muscles ? JSON.parse(r.secondary_muscles) : [],
    load: loadOf(!!r.uses_bodyweight, r.weight_kg, r.bw),
  }));
}

export function loadOf(usesBw: boolean, weight: number | null, bw: number | null): number | null {
  if (!usesBw) return weight;
  if (bw == null) return null;
  return (weight ?? 0) + bw;
}

export const e1rm = (load: number | null, reps: number | null) =>
  load != null && reps != null && reps >= 1 && reps <= 12 && load > 0 ? load * (1 + reps / 30) : null;

// ---------------------------------------------------------------------------
// Personal records
// ---------------------------------------------------------------------------
export type PrKind = 'weight' | 'reps' | 'volume';
export const PR_LABEL: Record<PrKind, string> = { weight: 'Heaviest', reps: 'Rep PR', volume: 'Best set' };

// What an exercise's history looks like before a given moment, for spotting new records.
export type Baseline = { sets: number; maxLoad: number | null; maxVolume: number | null; maxReps: number | null; repsAtLoad: { load: number; reps: number }[] };

export function emptyBaseline(): Baseline {
  return { sets: 0, maxLoad: null, maxVolume: null, maxReps: null, repsAtLoad: [] };
}

export function addToBaseline(b: Baseline, load: number | null, reps: number | null) {
  b.sets++;
  if (load != null && (b.maxLoad == null || load > b.maxLoad)) b.maxLoad = load;
  if (reps != null && (b.maxReps == null || reps > b.maxReps)) b.maxReps = reps;
  if (load != null && reps != null) {
    const v = load * reps;
    if (b.maxVolume == null || v > b.maxVolume) b.maxVolume = v;
    const at = b.repsAtLoad.find((x) => x.load === load);
    if (at) at.reps = Math.max(at.reps, reps);
    else b.repsAtLoad.push({ load, reps });
  }
}

// Strength-focused records: a heavier load than ever, more reps than ever at this load or heavier,
// or the best single set (load × reps). First-ever sets don't count as records.
export function prFor(b: Baseline, load: number | null, reps: number | null): PrKind | null {
  if (b.sets === 0 || reps == null || reps <= 0) return null;
  if (load == null || load <= 0) {
    return b.maxReps != null && reps > b.maxReps ? 'reps' : null;
  }
  if (b.maxLoad != null && load > b.maxLoad) return 'weight';
  const bestAtOrAbove = b.repsAtLoad.filter((x) => x.load >= load).reduce((m, x) => Math.max(m, x.reps), 0);
  if (b.repsAtLoad.length && reps > bestAtOrAbove) return 'reps';
  if (b.maxVolume != null && load * reps > b.maxVolume) return 'volume';
  return null;
}

// Walk the history in order and flag the sets that set a record when they were done.
export function flagPrs(facts: Fact[]): Map<string, PrKind> {
  const base = new Map<string, Baseline>();
  const out = new Map<string, PrKind>();
  let i = 0;
  while (i < facts.length) {
    // Compare a whole workout against what came before it, so two sets in one session don't both count.
    const wid = facts[i].workout_id;
    const group: Fact[] = [];
    while (i < facts.length && facts[i].workout_id === wid) group.push(facts[i++]);
    const bestInWorkout = new Map<string, { id: string; kind: PrKind; score: number }>();
    for (const f of group) {
      const b = base.get(f.exercise_id) ?? emptyBaseline();
      const k = prFor(b, f.load, f.reps);
      if (k) {
        const score = (k === 'weight' ? 3e6 : k === 'reps' ? 2e6 : 1e6) + (f.load ?? 0) * (f.reps ?? 0);
        const key = `${f.exercise_id}:${k}`;
        const cur = bestInWorkout.get(key);
        if (!cur || score > cur.score) bestInWorkout.set(key, { id: f.set_id, kind: k, score });
      }
    }
    for (const v of bestInWorkout.values()) out.set(v.id, v.kind);
    for (const f of group) {
      const b = base.get(f.exercise_id) ?? emptyBaseline();
      addToBaseline(b, f.load, f.reps);
      base.set(f.exercise_id, b);
    }
  }
  return out;
}

export function baselines(facts: Fact[], excludeWorkoutId?: string): Map<string, Baseline> {
  const m = new Map<string, Baseline>();
  for (const f of facts) {
    if (f.workout_id === excludeWorkoutId) continue;
    const b = m.get(f.exercise_id) ?? emptyBaseline();
    addToBaseline(b, f.load, f.reps);
    m.set(f.exercise_id, b);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Weekly working sets per muscle: primary = 1, each secondary = 0.5.
// ---------------------------------------------------------------------------
export function muscleSetsByWeek(facts: Fact[]): Map<string, Map<string, number>> {
  const weeks = new Map<string, Map<string, number>>();
  for (const f of facts) {
    const wk = localDate(weekStart(new Date(f.started_at)));
    const m = weeks.get(wk) ?? new Map<string, number>();
    m.set(f.primary_muscle, (m.get(f.primary_muscle) ?? 0) + 1);
    for (const s of f.secondary_muscles) m.set(s, (m.get(s) ?? 0) + 0.5);
    weeks.set(wk, m);
  }
  return weeks;
}
