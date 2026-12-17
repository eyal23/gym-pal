import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Badge, Button, Card, ClaudeBadge, Empty, Row, Screen, SectionTitle } from '@/components/ui';
import { ElapsedClock } from '@/components/workout/ElapsedClock';
import { useQuery } from '@/lib/db';
import { dayLabel, localDate, parseLocalDate, weekStart } from '@/lib/format';
import { activeWorkoutId, startWorkout } from '@/lib/repo';
import { useSyncState, syncNow } from '@/lib/sync';
import { lineText, templateLines, type TemplateLine } from '@/lib/templates';
import { C, R, S, SUPERSET_COLORS, T, sheet } from '@/lib/theme';

type Plan = { id: string; name: string; planned_date: string; status: string; created_by: string; reasoning: string | null; lines: TemplateLine[] };
type Routine = { id: string; name: string; folder: string | null; updated_by: string; lines: TemplateLine[]; last: string | null };

export default function Today() {
  const sync = useSyncState();
  const [refreshing, setRefreshing] = useState(false);

  const { data } = useQuery(async (db) => {
    const activeId = await activeWorkoutId(db);
    const active = activeId
      ? await db.getFirstAsync<{ id: string; name: string; started_at: string; done: number }>(
          `SELECT w.id, w.name, w.started_at,
             (SELECT count(*) FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
              WHERE we.workout_id = w.id AND s.completed_at IS NOT NULL AND s.deleted_at IS NULL AND we.deleted_at IS NULL) AS done
           FROM workouts w WHERE w.id = ?`,
          activeId
        )
      : null;
    const from = new Date();
    from.setDate(from.getDate() - 3);
    const planRows = await db.getAllAsync<Omit<Plan, 'lines'>>(
      `SELECT id, name, planned_date, status, created_by, reasoning FROM planned_sessions
       WHERE deleted_at IS NULL AND status IN ('planned', 'started') AND planned_date >= ?
       ORDER BY planned_date, created_at LIMIT 4`,
      localDate(from)
    );
    const plans: Plan[] = [];
    for (const p of planRows) plans.push({ ...p, lines: await templateLines(db, 'plan', p.id) });
    const routineRows = await db.getAllAsync<Omit<Routine, 'lines'>>(
      `SELECT r.id, r.name, r.folder, r.updated_by,
         (SELECT max(started_at) FROM workouts w WHERE w.routine_id = r.id AND w.deleted_at IS NULL) AS last
       FROM routines r WHERE r.deleted_at IS NULL ORDER BY coalesce(r.folder, ''), r.sort_order, r.name`
    );
    const routines: Routine[] = [];
    for (const r of routineRows) routines.push({ ...r, lines: await templateLines(db, 'routine', r.id) });
    const ws = weekStart(new Date());
    const week = await db.getAllAsync<{ started_at: string }>(
      'SELECT started_at FROM workouts WHERE deleted_at IS NULL AND finished_at IS NOT NULL AND started_at >= ?',
      ws.toISOString()
    );
    const total = await db.getFirstAsync<{ n: number }>('SELECT count(*) AS n FROM workouts WHERE deleted_at IS NULL');
    return { active, plans, routines, weekDays: new Set(week.map((w) => localDate(w.started_at))), total: total?.n ?? 0 };
  });

  async function start(opts: Parameters<typeof startWorkout>[0]) {
    if (data?.active) return router.push(`/workout/${data.active.id}`);
    const id = await startWorkout(opts);
    router.push(`/workout/${id}`);
  }

  const next = data?.plans[0];
  const upcoming = data?.plans.slice(1) ?? [];
  const folders = groupBy(data?.routines ?? [], (r) => r.folder ?? '');

  return (
    <Screen
      title="Today"
      subtitle={fullDate()}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={C.textDim}
          onRefresh={async () => {
            setRefreshing(true);
            await syncNow();
            setRefreshing(false);
          }}
        />
      }>
      <WeekStrip days={data?.weekDays ?? new Set()} />

      {data?.active ? (
        <Pressable onPress={() => router.push(`/workout/${data.active!.id}`)} style={styles.activeBanner}>
          <View style={styles.pulse} />
          <View style={{ flex: 1 }}>
            <Text style={[T.heading, { color: C.voltInk }]}>{data.active.name}</Text>
            <Text style={{ color: C.voltInk, opacity: 0.75, fontSize: 13 }}>
              In progress · {data.active.done} sets done
            </Text>
          </View>
          <ElapsedClock since={data.active.started_at} style={{ color: C.voltInk, fontSize: 20, fontWeight: '800' }} />
          <Icon name="right" size={16} color={C.voltInk} />
        </Pressable>
      ) : null}

      {!sync.firstSyncDone && data && data.total === 0 ? (
        <Card>
          <Text style={T.heading}>Getting your history…</Text>
          <Text style={T.dim}>The first sync downloads every workout so the app works offline.</Text>
        </Card>
      ) : null}

      {next ? <NextUp plan={next} onStart={() => start({ planId: next.id })} activeExists={!!data?.active} /> : null}

      {!next && data ? (
        <Card style={{ alignItems: 'flex-start' }}>
          <ClaudeBadge label="Gemini" />
          <Text style={T.heading}>No session planned</Text>
          <Text style={T.dim}>Let Gemini plan your next session from your history. It shows up here with targets for every set.</Text>
          <Button title="Generate workout" kind="claude" icon="sparkles" onPress={() => router.push('/generate')} />
        </Card>
      ) : null}

      {upcoming.length ? (
        <>
          <SectionTitle title="Coming up" />
          <Card style={{ padding: 0, gap: 0 }}>
            {upcoming.map((p, i) => (
              <Pressable key={p.id} onPress={() => router.push(`/plan/${p.id}`)} style={[styles.upRow, i > 0 && styles.topBorder]}>
                <View style={styles.dateBox}>
                  <Text style={styles.dateDay}>{parseLocalDate(p.planned_date).getDate()}</Text>
                  <Text style={styles.dateDow}>{dayLabel(p.planned_date).slice(0, 3)}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={T.body}>{p.name}</Text>
                  <Text style={T.small} numberOfLines={1}>
                    {p.lines.map((l) => l.name.replace(/ \(.*\)$/, '')).join(', ')}
                  </Text>
                </View>
                {p.created_by !== 'user' ? <Icon name="sparkles" size={14} color={C.claude} /> : null}
                <Icon name="right" size={14} color={C.textFaint} />
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}

      <Row>
        {next ? <Button title="Generate" kind="secondary" icon="sparkles" onPress={() => router.push('/generate')} style={{ flex: 1 }} /> : null}
        <Button title={next ? 'Empty' : 'Start empty workout'} kind="secondary" icon="plus" onPress={() => start({})} style={{ flex: 1 }} />
      </Row>

      <SectionTitle
        title="Routines"
        right={
          <Pressable onPress={() => router.push('/routine/edit')} hitSlop={10}>
            <Text style={{ color: C.volt, fontWeight: '700' }}>+ New</Text>
          </Pressable>
        }
      />
      {data && data.routines.length === 0 ? (
        <Card>
          <Empty
            icon="list"
            title="No routines yet"
            body="Build one yourself, save a past workout as a routine, or tap Generate workout to have Gemini plan one."
            action={<Button title="New routine" small onPress={() => router.push('/routine/edit')} />}
          />
        </Card>
      ) : null}
      {[...folders.entries()].map(([folder, routines]) => (
        <View key={folder} style={{ gap: S.sm }}>
          {folder ? <Text style={[T.dim, { fontWeight: '700' }]}>{folder}</Text> : null}
          <View style={styles.routineGrid}>
            {routines.map((r) => (
              <Pressable key={r.id} onPress={() => router.push(`/routine/${r.id}`)} style={({ pressed }) => [styles.routineCard, pressed && { opacity: 0.8 }]}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={T.heading} numberOfLines={1}>
                    {r.name}
                  </Text>
                  {r.updated_by === 'claude' ? <Icon name="sparkles" size={13} color={C.claude} /> : null}
                </Row>
                <Text style={T.small} numberOfLines={3}>
                  {r.lines.map((l) => l.name.replace(/ \(.*\)$/, '')).join(' · ') || 'Empty'}
                </Text>
                <Row style={{ justifyContent: 'space-between', marginTop: 'auto' }}>
                  <Text style={[T.small, { color: C.textFaint }]}>{r.last ? dayLabel(r.last) : 'Not done yet'}</Text>
                  <Pressable onPress={() => start({ routineId: r.id })} hitSlop={8} style={styles.playBtn}>
                    <Icon name="play" size={13} color={C.voltInk} />
                  </Pressable>
                </Row>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </Screen>
  );
}

function NextUp({ plan, onStart, activeExists }: { plan: Plan; onStart: () => void; activeExists: boolean }) {
  const overdue = plan.planned_date < localDate();
  return (
    <View style={styles.nextCard}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={[T.label, { color: C.claude }]}>{overdue ? `Planned for ${dayLabel(plan.planned_date)}` : `Next up · ${dayLabel(plan.planned_date)}`}</Text>
        {plan.created_by !== 'user' ? <ClaudeBadge by={plan.created_by} /> : <Badge label="Planned" />}
      </Row>
      <Pressable onPress={() => router.push(`/plan/${plan.id}`)}>
        <Text style={[T.title, { fontSize: 26 }]}>{plan.name}</Text>
        {plan.reasoning ? (
          <Text style={[T.dim, { marginTop: 6 }]} numberOfLines={3}>
            {plan.reasoning}
          </Text>
        ) : null}
      </Pressable>
      <View style={{ gap: 8 }}>
        {plan.lines.map((l, i) => (
          <Row key={i} gap={10}>
            <View style={[styles.lineDot, l.supersetGroup != null && { backgroundColor: SUPERSET_COLORS[(l.supersetGroup - 1) % SUPERSET_COLORS.length] }]} />
            <Text style={[T.body, { flex: 1 }]} numberOfLines={1}>
              {l.name}
            </Text>
            <Text style={[T.dim, T.num]}>{lineText(l)}</Text>
          </Row>
        ))}
      </View>
      <Button title={plan.status === 'started' || activeExists ? 'Resume workout' : 'Start workout'} icon="play" onPress={onStart} />
    </View>
  );
}

function WeekStrip({ days }: { days: Set<string> }) {
  const ws = weekStart(new Date());
  const today = localDate();
  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      {labels.map((l, i) => {
        const d = new Date(ws);
        d.setDate(ws.getDate() + i);
        const key = localDate(d);
        const done = days.has(key);
        const isToday = key === today;
        return (
          <View key={i} style={{ alignItems: 'center', gap: 6, flex: 1 }}>
            <Text style={[T.small, isToday && { color: C.text, fontWeight: '700' }]}>{l}</Text>
            <View style={[styles.weekDot, done && styles.weekDotDone, isToday && !done && styles.weekDotToday]}>
              {done ? <Icon name="check" size={14} color={C.voltInk} /> : <Text style={[T.small, { color: isToday ? C.text : C.textFaint }]}>{d.getDate()}</Text>}
            </View>
          </View>
        );
      })}
    </Row>
  );
}

function fullDate() {
  return new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

function groupBy<T>(xs: T[], key: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

const styles = sheet(() => ({
  activeBanner: { flexDirection: 'row', alignItems: 'center', gap: S.md, backgroundColor: C.volt, borderRadius: R.lg, padding: S.lg },
  pulse: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.voltInk },
  nextCard: { backgroundColor: C.surface, borderRadius: R.xl, padding: S.lg + 2, gap: S.lg, borderWidth: 1, borderColor: C.claudeLine },
  lineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.textFaint },
  upRow: { flexDirection: 'row', alignItems: 'center', gap: S.md, padding: S.md, paddingHorizontal: S.lg },
  topBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  dateBox: { width: 42, alignItems: 'center', backgroundColor: C.surface2, borderRadius: R.sm, paddingVertical: 4 },
  dateDay: { fontSize: 18, fontWeight: '800', color: C.text },
  dateDow: { fontSize: 10, fontWeight: '700', color: C.textDim, textTransform: 'uppercase' },
  routineGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: S.md },
  routineCard: { width: '47.5%', minHeight: 150, backgroundColor: C.surface, borderRadius: R.lg, padding: S.md + 2, gap: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  playBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: C.volt, alignItems: 'center', justifyContent: 'center' },
  weekDot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  weekDotDone: { backgroundColor: C.volt },
  weekDotToday: { borderWidth: 1.5, borderColor: C.textDim },
}));
