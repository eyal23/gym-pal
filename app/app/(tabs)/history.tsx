import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Button, ClaudeBadge, Empty, Row } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { bigKg, dayLabel, duration, monthLabel, timeOfDay } from '@/lib/format';
import { flagPrs, loadFacts } from '@/lib/stats';
import { C, R, S, T, sheet } from '@/lib/theme';

type W = { id: string; name: string; started_at: string; finished_at: string; planned_session_id: string | null; plan_by: string | null };
type Line = { workout_id: string; name: string; sets: number };

export default function History() {
  const insets = useSafeAreaInsets();
  const { data } = useQuery(async (db) => {
    const workouts = await db.getAllAsync<W>(
      `SELECT w.id, w.name, w.started_at, w.finished_at, w.planned_session_id, p.created_by AS plan_by
       FROM workouts w LEFT JOIN planned_sessions p ON p.id = w.planned_session_id
       WHERE w.deleted_at IS NULL AND w.finished_at IS NOT NULL ORDER BY w.started_at DESC`
    );
    const lines = await db.getAllAsync<Line>(
      `SELECT we.workout_id, e.name, count(s.id) AS sets FROM workout_exercises we
       JOIN exercises e ON e.id = we.exercise_id
       JOIN sets s ON s.workout_exercise_id = we.id AND s.deleted_at IS NULL AND s.completed_at IS NOT NULL
       WHERE we.deleted_at IS NULL GROUP BY we.id ORDER BY we.workout_id, we.position`
    );
    const facts = await loadFacts(db);
    return { workouts, lines, facts };
  });

  const sections = useMemo(() => {
    if (!data) return [];
    const prs = flagPrs(data.facts);
    const per = new Map<string, { volume: number; sets: number; prs: number }>();
    for (const f of data.facts) {
      const p = per.get(f.workout_id) ?? { volume: 0, sets: 0, prs: 0 };
      p.volume += (f.load ?? 0) * (f.reps ?? 0);
      p.sets++;
      if (prs.has(f.set_id)) p.prs++;
      per.set(f.workout_id, p);
    }
    const lines = new Map<string, Line[]>();
    for (const l of data.lines) lines.set(l.workout_id, [...(lines.get(l.workout_id) ?? []), l]);
    const out: { title: string; count: number; data: (W & { lines: Line[]; volume: number; sets: number; prs: number })[] }[] = [];
    for (const w of data.workouts) {
      const title = monthLabel(w.started_at);
      let sec = out[out.length - 1];
      if (!sec || sec.title !== title) out.push((sec = { title, count: 0, data: [] }));
      sec.count++;
      sec.data.push({ ...w, lines: lines.get(w.id) ?? [], ...(per.get(w.id) ?? { volume: 0, sets: 0, prs: 0 }) });
    }
    return out;
  }, [data]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SectionList
        sections={sections}
        keyExtractor={(w) => w.id}
        stickySectionHeadersEnabled
        initialNumToRender={8}
        contentContainerStyle={{ paddingTop: insets.top + S.md, paddingHorizontal: S.lg, paddingBottom: 120 }}
        ListHeaderComponent={
          <View style={{ paddingBottom: S.sm }}>
            <Text style={T.hero}>History</Text>
            {data ? <Text style={T.dim}>{data.workouts.length} workouts</Text> : null}
          </View>
        }
        ListEmptyComponent={data ? <Empty icon="history" title="No workouts yet" body="Finished workouts show up here. Coming from Strong or Hevy? Bring your history over." action={<Button title="Import history" small onPress={() => router.push('/import')} />} /> : undefined}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHead}>
            <Text style={T.label}>{section.title}</Text>
            <Text style={[T.small, { color: C.textFaint }]}>{section.count} workouts</Text>
          </View>
        )}
        renderItem={({ item: w }) => (
          <Pressable onPress={() => router.push(`/history/${w.id}`)} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={T.heading} numberOfLines={1}>
                  {w.name}
                </Text>
                <Text style={T.small}>
                  {dayLabel(w.started_at)} · {timeOfDay(w.started_at)}
                  {duration(w.started_at, w.finished_at) ? ` · ${duration(w.started_at, w.finished_at)}` : ''}
                </Text>
              </View>
              {w.prs ? (
                <View style={styles.prPill}>
                  <Icon name="trophy" size={11} color={C.gold} />
                  <Text style={{ color: C.gold, fontWeight: '800', fontSize: 12 }}>{w.prs}</Text>
                </View>
              ) : null}
            </Row>
            {w.plan_by && w.plan_by !== 'user' ? <ClaudeBadge by={w.plan_by} /> : null}
            <View style={{ gap: 3 }}>
              {w.lines.slice(0, 4).map((l, i) => (
                <Text key={i} style={[T.dim, { fontSize: 13 }]} numberOfLines={1}>
                  <Text style={[T.num, { color: C.text, fontWeight: '700' }]}>{l.sets} × </Text>
                  {l.name}
                </Text>
              ))}
              {w.lines.length > 4 ? <Text style={[T.small, { color: C.textFaint }]}>+{w.lines.length - 4} more</Text> : null}
            </View>
            <Row gap={S.lg}>
              <Text style={T.small}>
                <Text style={{ color: C.text, fontWeight: '700' }}>{w.sets}</Text> working sets
              </Text>
              {w.volume ? (
                <Text style={T.small}>
                  <Text style={{ color: C.text, fontWeight: '700' }}>{bigKg(w.volume)}</Text> lifted
                </Text>
              ) : null}
            </Row>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = sheet(() => ({
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: S.sm, backgroundColor: C.bg, marginTop: S.sm },
  card: { backgroundColor: C.surface, borderRadius: R.lg, padding: S.lg, gap: S.sm, marginBottom: S.md, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  prPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.goldSoft, paddingHorizontal: 8, paddingVertical: 4, borderRadius: R.pill },
}));
