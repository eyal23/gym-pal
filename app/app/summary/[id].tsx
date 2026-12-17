import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Button, Card, Row, Stat } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { bigKg, duration, kg, num } from '@/lib/format';
import { MUSCLE_LABEL } from '@/lib/muscles';
import { flagPrs, loadFacts, PR_LABEL } from '@/lib/stats';
import { C, R, S, T, sheet } from '@/lib/theme';

export default function Summary() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { data } = useQuery(
    async (db) => {
      const w = await db.getFirstAsync<any>('SELECT * FROM workouts WHERE id = ?', id);
      const exIds = await db.getAllAsync<{ exercise_id: string; name: string }>(
        `SELECT DISTINCT we.exercise_id, e.name FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
         WHERE we.workout_id = ? AND we.deleted_at IS NULL`,
        id
      );
      const facts = [];
      for (const e of exIds) facts.push(...(await loadFacts(db, { exerciseId: e.exercise_id })));
      facts.sort((a, b) => a.started_at.localeCompare(b.started_at));
      const targets = await db.getAllAsync<{ reps: number; target_reps_min: number | null; target_reps_max: number | null }>(
        `SELECT s.reps, s.target_reps_min, s.target_reps_max FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
         WHERE we.workout_id = ? AND s.deleted_at IS NULL AND s.completed_at IS NOT NULL AND s.set_type <> 'warmup'
           AND (s.target_reps_min IS NOT NULL OR s.target_reps_max IS NOT NULL)`,
        id
      );
      return { w, names: new Map(exIds.map((e) => [e.exercise_id, e.name])), facts, targets };
    },
    [id]
  );

  const view = useMemo(() => {
    if (!data?.w) return null;
    const prs = flagPrs(data.facts);
    const mine = data.facts.filter((f) => f.workout_id === id);
    const muscles = new Map<string, number>();
    for (const f of mine) {
      muscles.set(f.primary_muscle, (muscles.get(f.primary_muscle) ?? 0) + 1);
      for (const s of f.secondary_muscles) muscles.set(s, (muscles.get(s) ?? 0) + 0.5);
    }
    const inRange = data.targets.filter(
      (t) => (t.target_reps_min == null || t.reps >= t.target_reps_min) && (t.target_reps_max == null || t.reps <= t.target_reps_max)
    ).length;
    return {
      sets: mine.length,
      volume: mine.reduce((v, f) => v + (f.load ?? 0) * (f.reps ?? 0), 0),
      records: mine.filter((f) => prs.has(f.set_id)).map((f) => ({ f, kind: prs.get(f.set_id)! })),
      muscles: [...muscles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
      inRange,
      targeted: data.targets.length,
    };
  }, [data, id]);

  if (!data?.w || !view) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const { w } = data;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingTop: insets.top + S.xl, gap: S.lg, paddingBottom: 140 }}>
        <View style={styles.hero}>
          <View style={styles.medal}>
            <Icon name="check" size={34} color={C.voltInk} />
          </View>
          <Text style={[T.label, { color: C.volt }]}>Workout complete</Text>
          <Text style={[T.hero, { textAlign: 'center' }]}>{w.name}</Text>
        </View>
        <Card>
          <Row gap={S.md}>
            <Stat value={duration(w.started_at, w.finished_at) || '<2 min'} label="Duration" />
            <Stat value={String(view.sets)} label="Working sets" />
            <Stat value={view.volume ? bigKg(view.volume) : '–'} label="Volume" />
          </Row>
        </Card>

        {view.targeted ? (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
            <Icon name="sparkles" size={20} color={C.claude} />
            <Text style={[T.body, { flex: 1 }]}>
              <Text style={{ fontWeight: '800', color: C.claude }}>
                {view.inRange} of {view.targeted}
              </Text>{' '}
              planned sets landed in the target rep range.
            </Text>
          </Card>
        ) : null}

        {view.records.length ? (
          <Card>
            <Row>
              <Icon name="trophy" size={18} color={C.gold} />
              <Text style={T.heading}>
                {view.records.length} new {view.records.length === 1 ? 'record' : 'records'}
              </Text>
            </Row>
            {view.records.map(({ f, kind }) => (
              <Row key={f.set_id} style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={T.body}>{data.names.get(f.exercise_id)}</Text>
                  <Text style={[T.small, { color: C.gold }]}>{PR_LABEL[kind]}</Text>
                </View>
                <Text style={[T.body, T.num, { fontWeight: '800' }]}>
                  {f.load != null ? `${kg(f.load)} × ${f.reps}` : `${f.reps} reps`}
                </Text>
              </Row>
            ))}
          </Card>
        ) : null}

        {view.muscles.length ? (
          <Card>
            <Text style={T.heading}>Muscles worked</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {view.muscles.map(([m, n]) => (
                <View key={m} style={styles.muscle}>
                  <Text style={[T.body, { fontSize: 14 }]}>{MUSCLE_LABEL[m] ?? m}</Text>
                  <Text style={[T.num, { color: C.volt, fontWeight: '800' }]}>{num(n)}</Text>
                </View>
              ))}
            </View>
            <Text style={[T.small, { color: C.textFaint }]}>Sets per muscle. Secondary muscles count as half.</Text>
          </Card>
        ) : null}
      </ScrollView>
      <View style={[styles.bar, { paddingBottom: insets.bottom + S.md }]}>
        <Button title="Done" onPress={() => router.dismissAll()} />
      </View>
    </View>
  );
}

const styles = sheet(() => ({
  hero: { alignItems: 'center', gap: S.sm, paddingVertical: S.lg },
  medal: { width: 76, height: 76, borderRadius: 38, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center', marginBottom: S.sm },
  muscle: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.surface2, paddingHorizontal: 12, paddingVertical: 8, borderRadius: R.pill },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, backgroundColor: C.bg },
}));
