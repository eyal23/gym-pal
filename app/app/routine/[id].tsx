import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadTemplate, TemplateExercises } from '@/components/TemplateExercises';
import { ActionSheet, Badge, Button, ClaudeBadge, Confirm, Empty, Row } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { dayLabel } from '@/lib/format';
import { activeWorkoutId, deleteRoutine, startWorkout } from '@/lib/repo';
import { getDb } from '@/lib/db';
import { C, S, T } from '@/lib/theme';

export default function RoutineDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { data } = useQuery(
    async (db) => {
      const r = await db.getFirstAsync<any>(
        `SELECT r.*, (SELECT max(started_at) FROM workouts w WHERE w.routine_id = r.id AND w.deleted_at IS NULL) AS last,
                (SELECT count(*) FROM workouts w WHERE w.routine_id = r.id AND w.deleted_at IS NULL) AS times
         FROM routines r WHERE r.id = ?`,
        id
      );
      if (!r || r.deleted_at) return null;
      return { r, exercises: await loadTemplate(db, 'routine', id) };
    },
    [id]
  );
  if (data === null) return <Empty icon="list" title="Routine not found" />;
  if (!data) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const { r, exercises } = data;

  async function start() {
    const active = await activeWorkoutId(getDb());
    const wid = active ?? (await startWorkout({ routineId: id }));
    router.push(`/workout/${wid}`);
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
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
      <ScrollView contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 140 }}>
        <View style={{ gap: 6 }}>
          {r.folder ? <Text style={T.label}>{r.folder}</Text> : null}
          <Text style={[T.hero, { fontSize: 30 }]}>{r.name}</Text>
          <Row gap={6} style={{ flexWrap: 'wrap' }}>
            {r.updated_by === 'claude' ? <ClaudeBadge label="Updated by Claude" /> : null}
            <Badge label={`${exercises.length} exercises`} color={C.textDim} />
            <Badge label={r.last ? `Last done ${dayLabel(r.last).toLowerCase()}` : 'Not done yet'} color={C.textDim} />
          </Row>
          {r.notes ? <Text style={[T.dim, { marginTop: 4 }]}>{r.notes}</Text> : null}
        </View>
        {exercises.length ? <TemplateExercises exercises={exercises} /> : <Empty icon="list" title="No exercises" body="Edit the routine to add some." />}
      </ScrollView>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, paddingBottom: insets.bottom + S.md, backgroundColor: C.bg, flexDirection: 'row', gap: S.sm }}>
        <Button title="Edit" kind="secondary" icon="edit" onPress={() => router.push({ pathname: '/routine/edit', params: { id } })} style={{ flex: 1 }} />
        <Button title="Start" icon="play" onPress={start} style={{ flex: 2 }} disabled={!exercises.length} />
      </View>
      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        actions={[
          { label: 'Edit routine', icon: 'edit', onPress: () => router.push({ pathname: '/routine/edit', params: { id } }) },
          { label: 'Duplicate', icon: 'copy', onPress: () => router.push({ pathname: '/routine/edit', params: { copy: id } }) },
          { label: 'Delete routine', icon: 'trash', destructive: true, onPress: () => setConfirm(true) },
        ]}
      />
      <Confirm
        visible={confirm}
        title="Delete this routine?"
        body="Workouts you did from it stay in your history."
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          await deleteRoutine(id);
          router.back();
        }}
      />
    </View>
  );
}
