// All writes the app makes, in one place. Every function writes to the local copy;
// the sync engine pushes the changes to Supabase in the background.
import type { SQLiteDatabase } from 'expo-sqlite';

import { getDb, getUserId, insertRow, notifyChange, nowIso, softDelete, softDeleteWhere, updateRow, uuid } from './db';
import { localDate } from './format';
import { getSettings } from './settings';

export type SetRow = {
  id: string;
  workout_exercise_id: string;
  position: number;
  set_type: string;
  weight_kg: number | null;
  reps: number | null;
  seconds: number | null;
  metres: number | null;
  rpe: number | null;
  completed_at: string | null;
  target_reps_min: number | null;
  target_reps_max: number | null;
  target_weight_kg: number | null;
  target_rpe: number | null;
};

export type ExerciseRow = {
  id: string;
  user_id: string | null;
  name: string;
  equipment: string;
  primary_muscle: string;
  secondary_muscles: string;
  tracking_type: string;
  uses_bodyweight: number;
  default_rest_seconds: number | null;
  notes: string | null;
  created_by: string;
};

type TemplateSet = {
  set_type: string;
  target_reps_min: number | null;
  target_reps_max: number | null;
  target_weight_kg: number | null;
  target_rpe: number | null;
};
type TemplateExercise = {
  exercise_id: string;
  superset_group: number | null;
  rest_seconds_override: number | null;
  notes: string | null;
  sets: TemplateSet[];
};

// ---------------------------------------------------------------------------
// Reads shared by several screens
// ---------------------------------------------------------------------------
export async function activeWorkoutId(db: SQLiteDatabase): Promise<string | null> {
  const r = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM workouts WHERE finished_at IS NULL AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1'
  );
  return r?.id ?? null;
}

// The last completed sets of an exercise, from the most recent finished workout before `beforeIso`.
export async function previousSets(db: SQLiteDatabase, exerciseId: string, beforeIso: string, excludeWorkoutId?: string) {
  const we = await db.getFirstAsync<{ id: string }>(
    `SELECT we.id FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
     WHERE we.exercise_id = ? AND we.deleted_at IS NULL AND w.deleted_at IS NULL AND w.finished_at IS NOT NULL
       AND w.started_at < ? AND w.id <> ?
       AND EXISTS (SELECT 1 FROM sets s WHERE s.workout_exercise_id = we.id AND s.completed_at IS NOT NULL AND s.deleted_at IS NULL)
     ORDER BY w.started_at DESC, we.position DESC LIMIT 1`,
    exerciseId,
    beforeIso,
    excludeWorkoutId ?? ''
  );
  if (!we) return [];
  return db.getAllAsync<SetRow>(
    'SELECT * FROM sets WHERE workout_exercise_id = ? AND completed_at IS NOT NULL AND deleted_at IS NULL ORDER BY position',
    we.id
  );
}

async function templateFrom(db: SQLiteDatabase, kind: 'routine' | 'plan', id: string): Promise<TemplateExercise[]> {
  const [exTable, setTable, parentCol, setParentCol] =
    kind === 'routine'
      ? ['routine_exercises', 'routine_sets', 'routine_id', 'routine_exercise_id']
      : ['planned_exercises', 'planned_sets', 'planned_session_id', 'planned_exercise_id'];
  const exs = await db.getAllAsync<any>(
    `SELECT * FROM ${exTable} WHERE ${parentCol} = ? AND deleted_at IS NULL ORDER BY position`,
    id
  );
  const out: TemplateExercise[] = [];
  for (const e of exs) {
    const sets = await db.getAllAsync<TemplateSet>(
      `SELECT set_type, target_reps_min, target_reps_max, target_weight_kg, target_rpe FROM ${setTable}
       WHERE ${setParentCol} = ? AND deleted_at IS NULL ORDER BY position`,
      e.id
    );
    out.push({ exercise_id: e.exercise_id, superset_group: e.superset_group, rest_seconds_override: e.rest_seconds_override, notes: e.notes, sets });
  }
  return out;
}

async function restFor(db: SQLiteDatabase, exerciseId: string, override: number | null): Promise<number> {
  if (override != null) return override;
  const e = await db.getFirstAsync<{ default_rest_seconds: number | null }>('SELECT default_rest_seconds FROM exercises WHERE id = ?', exerciseId);
  return e?.default_rest_seconds ?? getSettings().defaultRestSeconds;
}

// ---------------------------------------------------------------------------
// Workouts
// ---------------------------------------------------------------------------
export async function startWorkout(opts: { routineId?: string; planId?: string; name?: string } = {}): Promise<string> {
  const db = getDb();
  let name = opts.name ?? 'Workout';
  let template: TemplateExercise[] = [];
  let routineId: string | null = opts.routineId ?? null;
  if (opts.planId) {
    const p = await db.getFirstAsync<{ name: string; routine_id: string | null }>('SELECT name, routine_id FROM planned_sessions WHERE id = ?', opts.planId);
    name = p?.name ?? name;
    routineId = p?.routine_id ?? null;
    template = await templateFrom(db, 'plan', opts.planId);
    await updateRow('planned_sessions', opts.planId, { status: 'started' }, false);
  } else if (opts.routineId) {
    const r = await db.getFirstAsync<{ name: string }>('SELECT name FROM routines WHERE id = ?', opts.routineId);
    name = r?.name ?? name;
    template = await templateFrom(db, 'routine', opts.routineId);
  } else {
    const h = new Date().getHours();
    name = h < 11 ? 'Morning workout' : h < 17 ? 'Afternoon workout' : 'Evening workout';
  }
  const workoutId = await insertRow('workouts', { name, started_at: nowIso(), routine_id: routineId, planned_session_id: opts.planId ?? null }, false);
  let pos = 1;
  for (const t of template) {
    const weId = await insertRow(
      'workout_exercises',
      {
        workout_id: workoutId,
        exercise_id: t.exercise_id,
        position: pos++,
        superset_group: t.superset_group,
        rest_seconds: await restFor(db, t.exercise_id, t.rest_seconds_override),
        notes: t.notes,
      },
      false
    );
    const sets = t.sets.length ? t.sets : [{ set_type: 'normal', target_reps_min: null, target_reps_max: null, target_weight_kg: null, target_rpe: null }];
    let sp = 1;
    for (const s of sets) await insertRow('sets', { workout_exercise_id: weId, position: sp++, ...s }, false);
  }
  notifyChange();
  return workoutId;
}

export async function addExercises(workoutId: string, exerciseIds: string[], supersetTogether = false) {
  const db = getDb();
  const w = await db.getFirstAsync<{ started_at: string }>('SELECT started_at FROM workouts WHERE id = ?', workoutId);
  const max = await db.getFirstAsync<{ p: number | null; g: number | null }>(
    'SELECT max(position) AS p, max(superset_group) AS g FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL',
    workoutId
  );
  let pos = (max?.p ?? 0) + 1;
  const group = supersetTogether && exerciseIds.length > 1 ? (max?.g ?? 0) + 1 : null;
  for (const exId of exerciseIds) {
    const weId = await insertRow(
      'workout_exercises',
      { workout_id: workoutId, exercise_id: exId, position: pos++, superset_group: group, rest_seconds: await restFor(db, exId, null) },
      false
    );
    // Copy the shape of last time (warm-ups, working sets) so the previous numbers line up.
    const prev = await previousSets(db, exId, w?.started_at ?? nowIso(), workoutId);
    const types = prev.length ? prev.map((p) => p.set_type) : ['normal', 'normal', 'normal'];
    let sp = 1;
    for (const t of types) await insertRow('sets', { workout_exercise_id: weId, position: sp++, set_type: t }, false);
  }
  notifyChange();
}

export async function addSet(weId: string) {
  const db = getDb();
  const last = await db.getFirstAsync<SetRow>(
    'SELECT * FROM sets WHERE workout_exercise_id = ? AND deleted_at IS NULL ORDER BY position DESC LIMIT 1',
    weId
  );
  await insertRow('sets', {
    workout_exercise_id: weId,
    position: (last?.position ?? 0) + 1,
    set_type: last?.set_type === 'warmup' ? 'normal' : (last?.set_type ?? 'normal'),
    target_reps_min: last?.target_reps_min ?? null,
    target_reps_max: last?.target_reps_max ?? null,
    target_weight_kg: last?.target_weight_kg ?? null,
    target_rpe: last?.target_rpe ?? null,
  });
}

export const updateSet = (id: string, patch: Partial<SetRow>) => updateRow('sets', id, patch);
export const deleteSet = (id: string) => softDelete('sets', id);

export async function removeExercise(weId: string) {
  await softDeleteWhere('sets', 'workout_exercise_id = ?', weId);
  await softDelete('workout_exercises', weId);
}

export async function moveExercise(workoutId: string, weId: string, dir: -1 | 1) {
  const db = getDb();
  const rows = await db.getAllAsync<{ id: string; position: number }>(
    'SELECT id, position FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL ORDER BY position',
    workoutId
  );
  const i = rows.findIndex((r) => r.id === weId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  [rows[i], rows[j]] = [rows[j], rows[i]];
  for (let k = 0; k < rows.length; k++) if (rows[k].position !== k + 1) await updateRow('workout_exercises', rows[k].id, { position: k + 1 }, false);
  notifyChange();
}

// Put two exercises in one superset and place the partner right after.
export async function linkSuperset(workoutId: string, weId: string, partnerId: string) {
  const db = getDb();
  const rows = await db.getAllAsync<{ id: string; position: number; superset_group: number | null }>(
    'SELECT id, position, superset_group FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL ORDER BY position',
    workoutId
  );
  const me = rows.find((r) => r.id === weId);
  const partner = rows.find((r) => r.id === partnerId);
  if (!me || !partner) return;
  const group = me.superset_group ?? partner.superset_group ?? Math.max(0, ...rows.map((r) => r.superset_group ?? 0)) + 1;
  const ordered = rows.filter((r) => r.id !== partnerId);
  const lastOfGroup = Math.max(...ordered.map((r, i) => (r.id === weId || r.superset_group === group ? i : -1)));
  ordered.splice(lastOfGroup + 1, 0, partner);
  for (let k = 0; k < ordered.length; k++) {
    const r = ordered[k];
    const patch: Record<string, unknown> = {};
    if (r.position !== k + 1) patch.position = k + 1;
    if ((r.id === weId || r.id === partnerId) && r.superset_group !== group) patch.superset_group = group;
    if (Object.keys(patch).length) await updateRow('workout_exercises', r.id, patch, false);
  }
  notifyChange();
}

export async function unlinkSuperset(weId: string) {
  await updateRow('workout_exercises', weId, { superset_group: null });
}

export async function replaceExercise(weId: string, exerciseId: string) {
  await updateRow('workout_exercises', weId, { exercise_id: exerciseId });
}

export async function finishWorkout(workoutId: string) {
  const db = getDb();
  // Drop sets that were never ticked, then exercises left with no sets.
  await softDeleteWhere(
    'sets',
    'completed_at IS NULL AND workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ?)',
    workoutId
  );
  await softDeleteWhere(
    'workout_exercises',
    'workout_id = ? AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.workout_exercise_id = workout_exercises.id AND s.deleted_at IS NULL)',
    workoutId
  );
  const w = await db.getFirstAsync<{ planned_session_id: string | null }>('SELECT planned_session_id FROM workouts WHERE id = ?', workoutId);
  await updateRow('workouts', workoutId, { finished_at: nowIso() }, false);
  if (w?.planned_session_id) await updateRow('planned_sessions', w.planned_session_id, { status: 'done' }, false);
  notifyChange();
}

export async function deleteWorkout(workoutId: string) {
  const db = getDb();
  const w = await db.getFirstAsync<{ planned_session_id: string | null; finished_at: string | null }>(
    'SELECT planned_session_id, finished_at FROM workouts WHERE id = ?',
    workoutId
  );
  await softDeleteWhere('sets', 'workout_exercise_id IN (SELECT id FROM workout_exercises WHERE workout_id = ?)', workoutId);
  await softDeleteWhere('workout_exercises', 'workout_id = ?', workoutId);
  await softDelete('workouts', workoutId, false);
  if (w?.planned_session_id && !w.finished_at) await updateRow('planned_sessions', w.planned_session_id, { status: 'planned' }, false);
  notifyChange();
}

export const renameWorkout = (id: string, name: string) => updateRow('workouts', id, { name });
export const setWorkoutNotes = (id: string, notes: string) => updateRow('workouts', id, { notes: notes || null });

// ---------------------------------------------------------------------------
// Routines
// ---------------------------------------------------------------------------
export type DraftSet = { id?: string; set_type: string; target_reps_min: number | null; target_reps_max: number | null; target_weight_kg: number | null; target_rpe: number | null };
export type DraftExercise = { id?: string; exercise_id: string; superset_group: number | null; rest_seconds_override: number | null; notes: string | null; sets: DraftSet[] };
export type DraftRoutine = { id?: string; name: string; folder: string | null; notes: string | null; exercises: DraftExercise[] };

export async function loadRoutineDraft(db: SQLiteDatabase, id: string): Promise<DraftRoutine | null> {
  const r = await db.getFirstAsync<any>('SELECT * FROM routines WHERE id = ?', id);
  if (!r) return null;
  const exs = await db.getAllAsync<any>('SELECT * FROM routine_exercises WHERE routine_id = ? AND deleted_at IS NULL ORDER BY position', id);
  const exercises: DraftExercise[] = [];
  for (const e of exs) {
    const sets = await db.getAllAsync<DraftSet>(
      'SELECT id, set_type, target_reps_min, target_reps_max, target_weight_kg, target_rpe FROM routine_sets WHERE routine_exercise_id = ? AND deleted_at IS NULL ORDER BY position',
      e.id
    );
    exercises.push({ id: e.id, exercise_id: e.exercise_id, superset_group: e.superset_group, rest_seconds_override: e.rest_seconds_override, notes: e.notes, sets });
  }
  return { id: r.id, name: r.name, folder: r.folder, notes: r.notes, exercises };
}

export async function saveRoutine(d: DraftRoutine): Promise<string> {
  const db = getDb();
  const routineId = d.id ?? uuid();
  if (d.id) await updateRow('routines', routineId, { name: d.name, folder: d.folder, notes: d.notes, updated_by: 'user' }, false);
  else {
    const n = await db.getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM routines WHERE deleted_at IS NULL');
    await insertRow('routines', { id: routineId, name: d.name, folder: d.folder, notes: d.notes, sort_order: n?.n ?? 0, updated_by: 'user' }, false);
  }
  const keepEx = new Set<string>();
  let pos = 1;
  for (const e of d.exercises) {
    const reId = e.id ?? uuid();
    keepEx.add(reId);
    await insertRow(
      'routine_exercises',
      { id: reId, routine_id: routineId, exercise_id: e.exercise_id, position: pos++, superset_group: e.superset_group, rest_seconds_override: e.rest_seconds_override, notes: e.notes },
      false
    );
    const keepSets = new Set<string>();
    let sp = 1;
    for (const s of e.sets) {
      const sid = s.id ?? uuid();
      keepSets.add(sid);
      await insertRow('routine_sets', { id: sid, routine_exercise_id: reId, position: sp++, set_type: s.set_type, target_reps_min: s.target_reps_min, target_reps_max: s.target_reps_max, target_weight_kg: s.target_weight_kg, target_rpe: s.target_rpe }, false);
    }
    const old = await db.getAllAsync<{ id: string }>('SELECT id FROM routine_sets WHERE routine_exercise_id = ? AND deleted_at IS NULL', reId);
    for (const o of old) if (!keepSets.has(o.id)) await softDelete('routine_sets', o.id, false);
  }
  const oldEx = await db.getAllAsync<{ id: string }>('SELECT id FROM routine_exercises WHERE routine_id = ? AND deleted_at IS NULL', routineId);
  for (const o of oldEx)
    if (!keepEx.has(o.id)) {
      await softDeleteWhere('routine_sets', 'routine_exercise_id = ?', o.id);
      await softDelete('routine_exercises', o.id, false);
    }
  notifyChange();
  return routineId;
}

export async function deleteRoutine(id: string) {
  await softDeleteWhere('routine_sets', 'routine_exercise_id IN (SELECT id FROM routine_exercises WHERE routine_id = ?)', id);
  await softDeleteWhere('routine_exercises', 'routine_id = ?', id);
  await softDelete('routines', id);
}

// Turn a logged workout into a routine: same exercises, each set's reps become the target.
export async function routineFromWorkout(workoutId: string): Promise<string> {
  const db = getDb();
  const w = await db.getFirstAsync<{ name: string }>('SELECT name FROM workouts WHERE id = ?', workoutId);
  const exs = await db.getAllAsync<any>('SELECT * FROM workout_exercises WHERE workout_id = ? AND deleted_at IS NULL ORDER BY position', workoutId);
  const draft: DraftRoutine = { name: w?.name ?? 'Routine', folder: null, notes: null, exercises: [] };
  for (const e of exs) {
    const sets = await db.getAllAsync<SetRow>('SELECT * FROM sets WHERE workout_exercise_id = ? AND deleted_at IS NULL ORDER BY position', e.id);
    draft.exercises.push({
      exercise_id: e.exercise_id,
      superset_group: e.superset_group,
      rest_seconds_override: null,
      notes: null,
      sets: sets.map((s) => ({ set_type: s.set_type, target_reps_min: s.reps, target_reps_max: s.reps, target_weight_kg: s.weight_kg != null && s.weight_kg >= 0 ? s.weight_kg : null, target_rpe: null })),
    });
  }
  return saveRoutine(draft);
}

// ---------------------------------------------------------------------------
// Plans, exercises, body weight, profile
// ---------------------------------------------------------------------------
export const skipPlan = (id: string) => updateRow('planned_sessions', id, { status: 'skipped' });
export const restorePlan = (id: string) => updateRow('planned_sessions', id, { status: 'planned' });

export async function saveExercise(e: {
  id?: string;
  name: string;
  equipment: string;
  primary_muscle: string;
  secondary_muscles: string[];
  tracking_type: string;
  uses_bodyweight: boolean;
  default_rest_seconds: number | null;
  notes: string | null;
}): Promise<string> {
  const row = { ...e, secondary_muscles: JSON.stringify(e.secondary_muscles), uses_bodyweight: e.uses_bodyweight ? 1 : 0 };
  if (e.id) {
    await updateRow('exercises', e.id, row);
    return e.id;
  }
  return insertRow('exercises', { ...row, archived: 0, created_by: 'user', user_id: getUserId() });
}

export async function logBodyWeight(day: string, weightKg: number) {
  const db = getDb();
  const existing = await db.getFirstAsync<{ id: string }>('SELECT id FROM body_weights WHERE measured_on = ? AND deleted_at IS NULL', day);
  if (existing) await updateRow('body_weights', existing.id, { weight_kg: weightKg });
  else await insertRow('body_weights', { measured_on: day, weight_kg: weightKg });
}
export const deleteBodyWeight = (id: string) => softDelete('body_weights', id);

export async function saveProfile(patch: {
  goal?: string;
  days_per_week?: number | null;
  preferred_split?: string | null;
  notes_for_claude?: string | null;
  session_minutes?: number | null;
}) {
  const db = getDb();
  const p = await db.getFirstAsync<{ id: string }>('SELECT id FROM profile WHERE deleted_at IS NULL LIMIT 1');
  if (p) await updateRow('profile', p.id, patch);
  else
    await insertRow('profile', {
      goal: 'strength',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
      ...patch,
    });
}

export async function ensureProfile() {
  const p = await getDb().getFirstAsync<{ id: string }>('SELECT id FROM profile LIMIT 1');
  if (!p) await insertRow('profile', { goal: 'strength', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC' });
}

export const today = () => localDate();

// ---------------------------------------------------------------------------
// Gyms: which exercises each gym has, so plans only use what's there.
// ---------------------------------------------------------------------------
export async function saveGym(g: { id?: string; name: string }): Promise<string> {
  if (g.id) {
    await updateRow('gyms', g.id, { name: g.name });
    return g.id;
  }
  const n = await getDb().getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM gyms WHERE deleted_at IS NULL');
  return insertRow('gyms', { name: g.name, notes: null, sort_order: n?.n ?? 0 });
}

export async function deleteGym(id: string) {
  await softDeleteWhere('gym_exercises', 'gym_id = ?', id);
  await softDelete('gyms', id);
}

// Adds exercises to a gym. One that was removed earlier gets its old row back, so the server
// never sees two live rows for the same gym and exercise.
export async function addGymExercises(gymId: string, exerciseIds: string[]) {
  const db = getDb();
  const rows = await db.getAllAsync<{ id: string; exercise_id: string; deleted_at: string | null }>(
    'SELECT id, exercise_id, deleted_at FROM gym_exercises WHERE gym_id = ? ORDER BY updated_at DESC',
    gymId
  );
  const byExercise = new Map<string, { id: string; deleted_at: string | null }>();
  for (const r of rows) {
    const seen = byExercise.get(r.exercise_id);
    if (!seen || (seen.deleted_at && !r.deleted_at)) byExercise.set(r.exercise_id, r);
  }
  for (const exId of new Set(exerciseIds)) {
    const old = byExercise.get(exId);
    if (old && !old.deleted_at) continue;
    if (old) await updateRow('gym_exercises', old.id, { deleted_at: null }, false);
    else await insertRow('gym_exercises', { gym_id: gymId, exercise_id: exId }, false);
  }
  notifyChange();
}

export async function removeGymExercise(gymId: string, exerciseId: string) {
  await softDeleteWhere('gym_exercises', 'gym_id = ? AND exercise_id = ?', gymId, exerciseId);
  notifyChange();
}
