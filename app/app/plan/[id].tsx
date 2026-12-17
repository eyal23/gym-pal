import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { loadTemplate, TemplateExercises } from '@/components/TemplateExercises';
import { Badge, Button, Card, ClaudeBadge, Empty, Row } from '@/components/ui';
import { getDb, useQuery } from '@/lib/db';
import { dayLabel } from '@/lib/format';
import { activeWorkoutId, restorePlan, skipPlan, startWorkout } from '@/lib/repo';
import { C, S, T } from '@/lib/theme';

const STATUS: Record<string, string> = { planned: 'Planned', started: 'In progress', done: 'Done', skipped: 'Skipped' };

export default function PlanDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { data } = useQuery(
    async (db) => {
      const p = await db.getFirstAsync<any>(
        `SELECT p.*, r.name AS routine_name,
           (SELECT id FROM workouts w WHERE w.planned_session_id = p.id AND w.deleted_at IS NULL ORDER BY started_at DESC LIMIT 1) AS workout_id
         FROM planned_sessions p LEFT JOIN routines r ON r.id = p.routine_id WHERE p.id = ?`,
        id
      );
      if (!p || p.deleted_at) return null;
      return { p, exercises: await loadTemplate(db, 'plan', id) };
    },
    [id]
  );
  if (data === null) return <Empty icon="calendar" title="Plan not found" />;
  if (!data) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const { p, exercises } = data;
  const open = p.status === 'planned' || p.status === 'started';

  async function start() {
    const db = getDb();
    const active = await activeWorkoutId(db);
    const wid = active ?? (await startWorkout({ planId: id }));
    router.push(`/workout/${wid}`);
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 140 }}>
        <View style={{ gap: 6 }}>
          <Text style={[T.label, { color: C.claude }]}>{dayLabel(p.planned_date)}</Text>
          <Text style={[T.hero, { fontSize: 30 }]}>{p.name}</Text>
          <Row gap={6} style={{ flexWrap: 'wrap' }}>
            {p.created_by !== 'user' ? <ClaudeBadge by={p.created_by} /> : null}
            <Badge label={STATUS[p.status] ?? p.status} color={p.status === 'done' ? C.volt : C.textDim} />
            {p.routine_name ? <Badge label={`From ${p.routine_name}`} color={C.textDim} /> : null}
          </Row>
        </View>
        {p.reasoning ? (
          <Card style={{ backgroundColor: C.claudeSoft, borderColor: C.claudeLine }}>
            <Row>
              <Icon name="sparkles" size={14} color={C.claude} />
              <Text style={[T.label, { color: C.claude }]}>Why this session</Text>
            </Row>
            <Text style={[T.body, { lineHeight: 22 }]}>{p.reasoning}</Text>
          </Card>
        ) : null}
        <TemplateExercises exercises={exercises} />
      </ScrollView>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: S.lg, paddingBottom: insets.bottom + S.md, backgroundColor: C.bg, flexDirection: 'row', gap: S.sm }}>
        {open ? (
          <>
            <Button title="Skip" kind="secondary" onPress={async () => { await skipPlan(id); router.back(); }} style={{ flex: 1 }} />
            <Button title={p.status === 'started' ? 'Resume' : 'Start'} icon="play" onPress={start} style={{ flex: 2 }} />
          </>
        ) : p.status === 'skipped' ? (
          <Button title="Restore plan" kind="secondary" onPress={() => restorePlan(id)} style={{ flex: 1 }} />
        ) : p.workout_id ? (
          <Button title="View workout" kind="secondary" onPress={() => router.push(`/history/${p.workout_id}`)} style={{ flex: 1 }} />
        ) : null}
      </View>
    </View>
  );
}
