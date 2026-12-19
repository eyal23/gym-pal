import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, StyleSheet, View } from 'react-native';

import { LineChart } from '@/components/charts';
import { ExerciseThumb } from '@/components/ExerciseThumb';
import { Icon } from '@/components/Icon';
import { Badge, Card, Chip, Empty, Row, SectionTitle, Stat } from '@/components/ui';
import { SetLine } from '@/components/SetLine';
import { useQuery } from '@/lib/db';
import { dayLabel, kg, num, shortDate } from '@/lib/format';
import { EQUIPMENT_LABEL, MUSCLE_LABEL } from '@/lib/muscles';
import type { ExerciseRow, SetRow } from '@/lib/repo';
import { e1rm, flagPrs, loadFacts, PR_LABEL } from '@/lib/stats';
import { C, R, S, T, sheet } from '@/lib/theme';

type Session = { workoutId: string; name: string; started_at: string; sets: (SetRow & { pr?: string })[] };

const RANGES = [
  { key: '3m', label: '3M', days: 92 },
  { key: '1y', label: '1Y', days: 365 },
  { key: 'all', label: 'All', days: 100000 },
] as const;

export default function ExerciseDetail() {
  const [now] = useState(() => Date.now());
  const { id } = useLocalSearchParams<{ id: string }>();
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('1y');
  const [showAll, setShowAll] = useState(false);

  const { data } = useQuery(
    async (db) => {
      const ex = await db.getFirstAsync<ExerciseRow>('SELECT * FROM exercises WHERE id = ?', id);
      if (!ex) return null;
      const facts = await loadFacts(db, { exerciseId: id });
      const rows = await db.getAllAsync<SetRow & { workout_id: string; wname: string; started_at: string }>(
        `SELECT s.*, w.id AS workout_id, w.name AS wname, w.started_at FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id AND we.deleted_at IS NULL
         JOIN workouts w ON w.id = we.workout_id AND w.deleted_at IS NULL AND w.finished_at IS NOT NULL
         WHERE we.exercise_id = ? AND s.deleted_at IS NULL AND s.completed_at IS NOT NULL
         ORDER BY w.started_at DESC, we.position, s.position`,
        id
      );
      return { ex, facts, rows };
    },
    [id]
  );

  const view = useMemo(() => {
    if (!data) return null;
    const { facts, rows } = data;
    const prs = flagPrs(facts);
    const sessions: Session[] = [];
    for (const r of rows) {
      let s = sessions[sessions.length - 1];
      if (!s || s.workoutId !== r.workout_id) {
        s = { workoutId: r.workout_id, name: r.wname, started_at: r.started_at, sets: [] };
        sessions.push(s);
      }
      s.sets.push({ ...r, pr: prs.get(r.id) });
    }
    const withLoad = facts.filter((f) => f.load != null && f.reps);
    const heaviest = withLoad.reduce<(typeof facts)[number] | null>((m, f) => (!m || f.load! > m.load! || (f.load === m.load && f.reps! > m.reps!) ? f : m), null);
    const bestSet = withLoad.reduce<(typeof facts)[number] | null>((m, f) => (!m || f.load! * f.reps! > m.load! * m.reps! ? f : m), null);
    const mostReps = facts.reduce<(typeof facts)[number] | null>((m, f) => (f.reps != null && (!m || f.reps > m.reps!) ? f : m), null);
    const best1rm = withLoad.reduce((m, f) => Math.max(m, e1rm(f.load, f.reps) ?? 0), 0);
    // Per-session top set for the chart.
    const byWorkout = new Map<string, { x: number; load: number | null; reps: number }>();
    for (const f of facts) {
      const cur = byWorkout.get(f.workout_id);
      const x = new Date(f.started_at).getTime();
      if (!cur) byWorkout.set(f.workout_id, { x, load: f.load, reps: f.reps ?? 0 });
      else {
        if (f.load != null && (cur.load == null || f.load > cur.load)) cur.load = f.load;
        cur.reps = Math.max(cur.reps, f.reps ?? 0);
      }
    }
    const usesLoad = withLoad.length > 0 && withLoad.some((f) => (f.load ?? 0) > 0);
    const series = [...byWorkout.values()].map((v) => ({ x: v.x, y: usesLoad ? (v.load ?? 0) : v.reps })).filter((p) => p.y > 0);
    // Rep records: most reps at each load, heaviest first.
    const atLoad = new Map<number, { reps: number; date: string }>();
    for (const f of withLoad) {
      const cur = atLoad.get(f.load!);
      if (!cur || f.reps! > cur.reps) atLoad.set(f.load!, { reps: f.reps!, date: f.started_at });
    }
    const repRecords = [...atLoad.entries()].sort((a, b) => b[0] - a[0]).slice(0, 8);
    return { sessions, heaviest, bestSet, mostReps, best1rm, series, usesLoad, repRecords };
  }, [data]);

  if (data === null) return <Empty icon="list" title="Exercise not found" />;
  if (!data || !view) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const { ex } = data;
  const secondary: string[] = ex.secondary_muscles ? JSON.parse(ex.secondary_muscles) : [];
  const cutoff = now - RANGES.find((r) => r.key === range)!.days * 86400000;
  const points = view.series.filter((p) => p.x >= cutoff);
  const sessions = showAll ? view.sessions : view.sessions.slice(0, 8);
  const custom = !!ex.user_id;

  return (
    <>
      <Stack.Screen
        options={{
          title: '',
          headerRight: custom
            ? () => (
                <Pressable onPress={() => router.push({ pathname: '/exercise/edit', params: { id: ex.id } })} hitSlop={10}>
                  <Text style={{ color: C.volt, fontSize: 16, fontWeight: '600' }}>Edit</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 80 }}>
        <View style={{ gap: S.sm }}>
          <Row gap={S.md} style={{ alignItems: 'center' }}>
            <ExerciseThumb name={ex.name} muscle={ex.primary_muscle} size={96} />
            <Text style={[T.hero, { fontSize: 28, flex: 1 }]}>{ex.name}</Text>
          </Row>
          <Row style={{ flexWrap: 'wrap' }} gap={6}>
            <Badge label={MUSCLE_LABEL[ex.primary_muscle]} color={C.voltInk} bg={C.volt} />
            {secondary.map((m) => (
              <Badge key={m} label={MUSCLE_LABEL[m] ?? m} color={C.textDim} />
            ))}
            <Badge label={EQUIPMENT_LABEL[ex.equipment] ?? ex.equipment} color={C.textDim} />
            {ex.uses_bodyweight ? <Badge label="Body weight counts" color={C.textDim} /> : null}
            {ex.created_by === 'claude' ? <Badge label="Added by Claude" color={C.claude} bg={C.claudeSoft} icon="sparkles" /> : null}
          </Row>
          {ex.notes ? <Text style={T.dim}>{ex.notes}</Text> : null}
        </View>

        {view.sessions.length === 0 ? (
          <Card>
            <Empty icon="dumbbell" title="No history yet" body="Records and progress show up here after your first session." />
          </Card>
        ) : (
          <>
            <Card>
              <Row gap={S.md}>
                {view.usesLoad ? (
                  <>
                    <Stat value={view.heaviest ? kg(view.heaviest.load) : '–'} label={view.heaviest ? `Heaviest ×${view.heaviest.reps}` : 'Heaviest'} accent={C.volt} />
                    <Stat value={view.bestSet ? `${num(view.bestSet.load)}×${view.bestSet.reps}` : '–'} label="Best set" />
                  </>
                ) : null}
                <Stat value={view.mostReps?.reps != null ? String(view.mostReps.reps) : '–'} label="Most reps" accent={view.usesLoad ? undefined : C.volt} />
                <Stat value={String(view.sessions.length)} label="Sessions" />
              </Row>
              {view.best1rm ? <Text style={[T.small, { color: C.textFaint }]}>Estimated 1RM {kg(Math.round(view.best1rm * 2) / 2)}</Text> : null}
            </Card>

            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={T.heading}>{view.usesLoad ? 'Top set' : 'Most reps'}</Text>
                <Row gap={6}>
                  {RANGES.map((r) => (
                    <Chip key={r.key} label={r.label} active={range === r.key} onPress={() => setRange(r.key)} />
                  ))}
                </Row>
              </Row>
              {points.length > 1 ? (
                <LineChart points={points} format={(n) => (view.usesLoad ? `${Math.round(n)}` : `${Math.round(n)}`)} xLabel={(x) => shortDate(new Date(x))} />
              ) : (
                <Text style={T.dim}>Not enough sessions in this range.</Text>
              )}
            </Card>

            {view.repRecords.length ? (
              <Card>
                <Text style={T.heading}>Most reps at each weight</Text>
                <View style={{ gap: 0 }}>
                  {view.repRecords.map(([load, r], i) => (
                    <Row key={load} style={[styles.recRow, i > 0 && styles.recBorder]}>
                      <Text style={[T.body, T.num, { width: 90, fontWeight: '700' }]}>{kg(load)}</Text>
                      <Text style={[T.body, T.num, { flex: 1 }]}>{r.reps} reps</Text>
                      <Text style={[T.small, { color: C.textFaint }]}>{shortDate(r.date)}</Text>
                    </Row>
                  ))}
                </View>
              </Card>
            ) : null}

            <SectionTitle title="History" />
            {sessions.map((s) => (
              <Card key={s.workoutId} onPress={() => router.push(`/history/${s.workoutId}`)} style={{ gap: S.sm }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={T.heading}>{dayLabel(s.started_at)}</Text>
                  <Text style={T.small}>{s.name}</Text>
                </Row>
                {(() => {
                  let n = 0;
                  return s.sets.map((x) => <SetLine key={x.id} s={x} index={x.set_type === 'warmup' ? 0 : n++} usesBw={!!ex.uses_bodyweight} />);
                })()}
              </Card>
            ))}
            {!showAll && view.sessions.length > 8 ? (
              <Pressable onPress={() => setShowAll(true)} style={{ alignItems: 'center', padding: S.md }}>
                <Text style={{ color: C.volt, fontWeight: '700' }}>Show all {view.sessions.length} sessions</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = sheet(() => ({
  recRow: { paddingVertical: 9 },
  recBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
}));
