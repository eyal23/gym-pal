import type { SQLiteDatabase } from 'expo-sqlite';

import { kg, repRange } from './format';

export type TemplateLine = {
  exerciseId: string;
  name: string;
  primaryMuscle: string;
  sets: number;
  warmups: number;
  reps: string | null;
  weight: number | null;
  rpe: number | null;
  supersetGroup: number | null;
  notes: string | null;
};

// One line per exercise of a routine or plan: "3 × 6–8 · 90 kg".
export async function templateLines(db: SQLiteDatabase, kind: 'routine' | 'plan', id: string): Promise<TemplateLine[]> {
  const [exT, setT, parent, setParent] =
    kind === 'routine'
      ? ['routine_exercises', 'routine_sets', 'routine_id', 'routine_exercise_id']
      : ['planned_exercises', 'planned_sets', 'planned_session_id', 'planned_exercise_id'];
  const rows = await db.getAllAsync<any>(
    `SELECT x.id, x.exercise_id, x.superset_group, x.notes, e.name, e.primary_muscle,
            (SELECT count(*) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type <> 'warmup') AS sets,
            (SELECT count(*) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type = 'warmup') AS warmups,
            (SELECT min(target_reps_min) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type <> 'warmup') AS rmin,
            (SELECT max(target_reps_max) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type <> 'warmup') AS rmax,
            (SELECT max(target_weight_kg) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type <> 'warmup') AS w,
            (SELECT max(target_rpe) FROM ${setT} s WHERE s.${setParent} = x.id AND s.deleted_at IS NULL AND s.set_type <> 'warmup') AS rpe
     FROM ${exT} x JOIN exercises e ON e.id = x.exercise_id
     WHERE x.${parent} = ? AND x.deleted_at IS NULL ORDER BY x.position`,
    id
  );
  return rows.map((r) => ({
    exerciseId: r.exercise_id,
    name: r.name,
    primaryMuscle: r.primary_muscle,
    sets: r.sets,
    warmups: r.warmups,
    reps: repRange(r.rmin, r.rmax),
    weight: r.w,
    rpe: r.rpe,
    supersetGroup: r.superset_group,
    notes: r.notes,
  }));
}

export function lineText(l: TemplateLine): string {
  const parts = [`${l.sets} × ${l.reps ?? '—'}`];
  if (l.weight != null) parts.push(kg(l.weight));
  if (l.rpe != null) parts.push(`@${l.rpe}`);
  return parts.join(' · ');
}
