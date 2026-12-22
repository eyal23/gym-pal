// Import workout history from a Strong or Hevy CSV export, straight into the phone's copy.
// Sync then uploads it. Re-importing the same file is safe: workouts already imported
// (same import_key) are skipped. Keys for Strong match scripts/strong-import, so history
// loaded by that script isn't duplicated.
import type { SQLiteDatabase } from 'expo-sqlite';

import { getDb, insertRow, notifyChange } from './db';
import type { IWorkout, Parsed } from './importParse';

export { detectSource, parseCsv, parseDate, parseExport, strongHasUnit } from './importParse';
export type { IWorkout, Parsed, Source } from './importParse';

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
