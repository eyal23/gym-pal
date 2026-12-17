import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { SetLine } from '@/components/SetLine';
import { ActionSheet, Card, ClaudeBadge, Confirm, Empty, Row, Stat } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { bigKg, dayLabel, duration, timeOfDay } from '@/lib/format';
import { deleteWorkout, routineFromWorkout, type SetRow } from '@/lib/repo';
import { flagPrs, loadFacts } from '@/lib/stats';
import { C, S, SUPERSET_COLORS, T } from '@/lib/theme';

export default function WorkoutDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data } = useQuery(
    async (db) => {
      const w = await db.getFirstAsync<any>(
        `SELECT w.*, p.created_by AS plan_by, p.name AS plan_name FROM workouts w LEFT JOIN planned_sessions p ON p.id = w.planned_session_id WHERE w.id = ?`,
        id
      );
      if (!w || w.deleted_at) return null;
      const exs = await db.getAllAsync<any>(
        `SELECT we.id, we.exercise_id, we.superset_group, e.name, e.uses_bodyweight FROM workout_exercises we
         JOIN exercises e ON e.id = we.exercise_id WHERE we.workout_id = ? AND we.deleted_at IS NULL ORDER BY we.position`,
        id
      );
      const sets = await db.getAllAsync<SetRow>(
        `SELECT s.* FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
         WHERE we.workout_id = ? AND s.deleted_at IS NULL AND s.completed_at IS NOT NULL ORDER BY s.position`,
        id
      );
      // PRs are judged against everything before this workout, so load the full history of these exercises.
      const facts = [];
      for (const e of exs) facts.push(...(await loadFacts(db, { exerciseId: e.exercise_id })));
      facts.sort((a, b) => a.started_at.localeCompare(b.started_at));
      return { w, exs, sets, facts };
    },
    [id]
  );

  const view = useMemo(() => {
    if (!data) return null;
    const prs = flagPrs(data.facts);
    const mine = data.facts.filter((f) => f.workout_id === id);
    return {
      prs,
      volume: mine.reduce((v, f) => v + (f.load ?? 0) * (f.reps ?? 0), 0),
      working: mine.length,
      prCount: mine.filter((f) => prs.has(f.set_id)).length,
    };
  }, [data, id]);

  if (data === null) return <Empty icon="history" title="Workout not found" />;
  if (!data || !view) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const { w, exs, sets } = data;

  return (
    <>
      <Stack.Screen
        options={{
          title: '',
          headerRight: () => (
            <Pressable onPress={() => setMenu(true)} hitSlop={10}>
              <Text style={{ color: C.volt, fontSize: 16, fontWeight: '600' }}>Options</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 80 }}>
        <View style={{ gap: 6 }}>
          <Text style={[T.hero, { fontSize: 28 }]}>{w.name}</Text>
          <Text style={T.dim}>
            {dayLabel(w.started_at)} · {timeOfDay(w.started_at)}
            {duration(w.started_at, w.finished_at) ? ` · ${duration(w.started_at, w.finished_at)}` : ''}
            {w.imported_from === 'strong' ? ' · imported from Strong' : ''}
          </Text>
          {w.plan_by && w.plan_by !== 'user' ? <ClaudeBadge by={w.plan_by} /> : null}
          {w.notes ? <Text style={[T.body, { color: C.textDim, marginTop: 4 }]}>{w.notes}</Text> : null}
        </View>
        <Card>
          <Row gap={S.md}>
            <Stat value={String(view.working)} label="Working sets" />
            <Stat value={view.volume ? bigKg(view.volume) : '–'} label="Volume" />
            <Stat value={String(view.prCount)} label="Records" accent={view.prCount ? C.gold : undefined} />
          </Row>
        </Card>
        {exs.map((e: any) => {
          const mine = sets.filter((s) => s.workout_exercise_id === e.id);
          let n = 0;
          return (
            <Card key={e.id} onPress={() => router.push(`/exercise/${e.exercise_id}`)} style={{ gap: S.sm }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={[T.heading, { flex: 1 }]}>{e.name}</Text>
                {e.superset_group != null ? (
                  <Text style={[T.label, { color: SUPERSET_COLORS[(e.superset_group - 1) % SUPERSET_COLORS.length] }]}>Superset</Text>
                ) : null}
              </Row>
              {mine.map((s) => (
                <SetLine key={s.id} s={{ ...s, pr: view.prs.get(s.id) }} index={s.set_type === 'warmup' ? 0 : n++} usesBw={!!e.uses_bodyweight} />
              ))}
            </Card>
          );
        })}
      </ScrollView>
      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        actions={[
          { label: 'Edit workout', icon: 'edit', onPress: () => router.push(`/workout/${w.id}`) },
          {
            label: 'Save as routine',
            icon: 'copy',
            onPress: async () => {
              const rid = await routineFromWorkout(w.id);
              router.push(`/routine/${rid}`);
            },
          },
          { label: 'Delete workout', icon: 'trash', destructive: true, onPress: () => setConfirmDelete(true) },
        ]}
      />
      <Confirm
        visible={confirmDelete}
        title="Delete this workout?"
        body="It disappears from your history, stats and records."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false);
          await deleteWorkout(w.id);
          router.back();
        }}
      />
    </>
  );
}
