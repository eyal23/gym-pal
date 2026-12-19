import type { SQLiteDatabase } from 'expo-sqlite';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { ExerciseThumb } from '@/components/ExerciseThumb';
import { Icon } from '@/components/Icon';
import { Card, Row } from '@/components/ui';
import { TYPE_META } from '@/components/workout/SetRow';
import { kg, num, repRange } from '@/lib/format';
import { MUSCLE_LABEL } from '@/lib/muscles';
import { C, S, SUPERSET_COLORS, T, sheet } from '@/lib/theme';

export type TExercise = {
  id: string;
  exercise_id: string;
  name: string;
  primary_muscle: string;
  superset_group: number | null;
  rest_seconds_override: number | null;
  notes: string | null;
  sets: { id: string; set_type: string; target_reps_min: number | null; target_reps_max: number | null; target_weight_kg: number | null; target_rpe: number | null }[];
};

export async function loadTemplate(db: SQLiteDatabase, kind: 'routine' | 'plan', id: string): Promise<TExercise[]> {
  const [exT, setT, parent, setParent] =
    kind === 'routine'
      ? ['routine_exercises', 'routine_sets', 'routine_id', 'routine_exercise_id']
      : ['planned_exercises', 'planned_sets', 'planned_session_id', 'planned_exercise_id'];
  const exs = await db.getAllAsync<Omit<TExercise, 'sets'>>(
    `SELECT x.id, x.exercise_id, x.superset_group, x.rest_seconds_override, x.notes, e.name, e.primary_muscle
     FROM ${exT} x JOIN exercises e ON e.id = x.exercise_id WHERE x.${parent} = ? AND x.deleted_at IS NULL ORDER BY x.position`,
    id
  );
  const out: TExercise[] = [];
  for (const e of exs)
    out.push({
      ...e,
      sets: await db.getAllAsync(
        `SELECT id, set_type, target_reps_min, target_reps_max, target_weight_kg, target_rpe FROM ${setT} WHERE ${setParent} = ? AND deleted_at IS NULL ORDER BY position`,
        e.id
      ),
    });
  return out;
}

export function TemplateExercises({ exercises }: { exercises: TExercise[] }) {
  return (
    <View style={{ gap: S.md }}>
      {exercises.map((e) => {
        const color = e.superset_group != null ? SUPERSET_COLORS[(e.superset_group - 1) % SUPERSET_COLORS.length] : null;
        let n = 0;
        return (
          <Card key={e.id} onPress={() => router.push(`/exercise/${e.exercise_id}`)} style={[{ gap: S.sm }, color ? { borderLeftWidth: 3, borderLeftColor: color } : null]}>
            <Row style={{ justifyContent: 'space-between' }}>
              <ExerciseThumb name={e.name} muscle={e.primary_muscle} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={T.heading}>{e.name}</Text>
                <Text style={T.small}>
                  {MUSCLE_LABEL[e.primary_muscle]}
                  {e.rest_seconds_override != null ? ` · rest ${Math.floor(e.rest_seconds_override / 60)}:${String(e.rest_seconds_override % 60).padStart(2, '0')}` : ''}
                </Text>
              </View>
              {color ? <Text style={[T.label, { color }]}>Superset</Text> : null}
            </Row>
            {e.notes ? (
              <Row gap={6} style={{ alignItems: 'flex-start' }}>
                <Icon name="sparkles" size={12} color={C.claude} />
                <Text style={[T.small, { color: C.claude, flex: 1 }]}>{e.notes}</Text>
              </Row>
            ) : null}
            {e.sets.map((s) => {
              const meta = TYPE_META[s.set_type] ?? TYPE_META.normal;
              const label = meta.short || String(++n);
              const reps = repRange(s.target_reps_min, s.target_reps_max);
              return (
                <Row key={s.id} gap={10}>
                  <Text style={[styles.idx, { color: meta.color }]}>{label}</Text>
                  <Text style={[T.body, T.num, { flex: 1 }]}>
                    {reps ? `${reps} reps` : 'Any reps'}
                    {s.target_weight_kg != null ? <Text style={{ color: C.textDim }}> · {kg(s.target_weight_kg)}</Text> : null}
                    {s.target_rpe != null ? <Text style={{ color: C.textDim }}> · RPE {num(s.target_rpe)}</Text> : null}
                  </Text>
                </Row>
              );
            })}
          </Card>
        );
      })}
    </View>
  );
}

const styles = sheet(() => ({
  idx: { width: 18, textAlign: 'center', fontWeight: '800', fontSize: 13 },
}));
