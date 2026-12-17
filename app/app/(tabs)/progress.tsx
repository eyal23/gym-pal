import { useMemo, useState } from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';

import { BarList, ColumnChart, LineChart } from '@/components/charts';
import { Icon } from '@/components/Icon';
import { Button, Card, Chip, Row, Screen, SectionTitle, Stat } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { kg, localDate, num, parseLocalDate, parseNum, shortDate, weekStart } from '@/lib/format';
import { MUSCLE_GROUPS, MUSCLE_LABEL } from '@/lib/muscles';
import { logBodyWeight } from '@/lib/repo';
import { loadFacts, muscleSetsByWeek } from '@/lib/stats';
import { C, R, S, T, sheet } from '@/lib/theme';

export default function Progress() {
  const [now] = useState(() => Date.now());
  const [weekOffset, setWeekOffset] = useState(0);
  const [grouped, setGrouped] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  const { data } = useQuery(async (db) => {
    const since = new Date();
    since.setDate(since.getDate() - 7 * 26);
    const facts = await loadFacts(db, { sinceIso: weekStart(since).toISOString() });
    const workouts = await db.getAllAsync<{ started_at: string }>(
      'SELECT started_at FROM workouts WHERE deleted_at IS NULL AND finished_at IS NOT NULL AND started_at >= ?',
      weekStart(since).toISOString()
    );
    const bw = await db.getAllAsync<{ measured_on: string; weight_kg: number }>(
      'SELECT measured_on, weight_kg FROM body_weights WHERE deleted_at IS NULL ORDER BY measured_on'
    );
    return { facts, workouts, bw };
  });

  const view = useMemo(() => {
    if (!data) return null;
    const weeks = muscleSetsByWeek(data.facts);
    const thisWeek = weekStart(new Date());
    const wk = new Date(thisWeek);
    wk.setDate(wk.getDate() - 7 * weekOffset);
    const m = weeks.get(localDate(wk)) ?? new Map<string, number>();
    let items = [...m.entries()].map(([k, v]) => ({ label: MUSCLE_LABEL[k] ?? k, value: v }));
    if (grouped)
      items = MUSCLE_GROUPS.map((g) => ({ label: g.label, value: g.muscles.reduce((a, x) => a + (m.get(x) ?? 0), 0) })).filter((x) => x.value > 0);
    items.sort((a, b) => b.value - a.value);
    const total = [...m.entries()].reduce((a, [, v]) => a + v, 0);
    // Workouts per week, last 12 weeks.
    const perWeek: number[] = [];
    const labels: string[] = [];
    for (let i = 11; i >= 0; i--) {
      const s = new Date(thisWeek);
      s.setDate(s.getDate() - 7 * i);
      const e = new Date(s);
      e.setDate(e.getDate() + 7);
      perWeek.push(data.workouts.filter((w) => new Date(w.started_at) >= s && new Date(w.started_at) < e).length);
      labels.push(i === 0 ? 'This week' : shortDate(s).replace(/ \d\d$/, ''));
    }
    const avg = perWeek.slice(0, 11).reduce((a, b) => a + b, 0) / 11;
    const workingSets = data.facts.filter((f) => new Date(f.started_at) >= wk && new Date(f.started_at) < new Date(wk.getTime() + 7 * 86400000)).length;
    return { items, wk, total, perWeek, labels, avg, workingSets };
  }, [data, weekOffset, grouped]);

  const bwPoints = (data?.bw ?? []).map((b) => ({ x: parseLocalDate(b.measured_on).getTime(), y: b.weight_kg }));
  const latest = data?.bw[data.bw.length - 1];
  const monthAgo = data?.bw.filter((b) => b.measured_on <= localDate(new Date(now - 30 * 86400000))).pop();

  return (
    <Screen title="Progress">
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Pressable onPress={() => setWeekOffset(weekOffset + 1)} hitSlop={10} style={styles.navBtn}>
            <Icon name="left" size={14} color={C.text} />
          </Pressable>
          <View style={{ alignItems: 'center' }}>
            <Text style={T.heading}>{weekOffset === 0 ? 'This week' : weekOffset === 1 ? 'Last week' : `Week of ${view ? shortDate(view.wk) : ''}`}</Text>
            <Text style={T.small}>Working sets per muscle</Text>
          </View>
          <Pressable onPress={() => setWeekOffset(Math.max(0, weekOffset - 1))} hitSlop={10} style={[styles.navBtn, weekOffset === 0 && { opacity: 0.3 }]}>
            <Icon name="right" size={14} color={C.text} />
          </Pressable>
        </Row>
        <Row gap={6}>
          <Chip label="Muscles" active={!grouped} onPress={() => setGrouped(false)} />
          <Chip label="Groups" active={grouped} onPress={() => setGrouped(true)} />
          <View style={{ flex: 1 }} />
          <Text style={[T.small, T.num]}>{view?.workingSets ?? 0} sets logged</Text>
        </Row>
        {view && view.items.length ? (
          <BarList items={view.items} format={(n) => num(n)} />
        ) : (
          <Text style={[T.dim, { paddingVertical: S.md }]}>Nothing logged this week yet.</Text>
        )}
        <Text style={[T.small, { color: C.textFaint }]}>Warm-ups don't count. Secondary muscles count as half a set.</Text>
      </Card>

      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={T.heading}>Workouts per week</Text>
          <Text style={[T.small, T.num]}>avg {view ? view.avg.toFixed(1) : '–'}</Text>
        </Row>
        {view ? <ColumnChart values={view.perWeek} labels={view.labels} /> : null}
      </Card>

      <SectionTitle title="Body weight" right={<Pressable onPress={() => setLogOpen(true)} hitSlop={10}><Text style={{ color: C.volt, fontWeight: '700' }}>+ Log</Text></Pressable>} />
      <Card>
        <Row gap={S.md}>
          <Stat value={latest ? kg(latest.weight_kg) : '–'} label={latest ? `Latest · ${shortDate(latest.measured_on)}` : 'No weigh-ins yet'} accent={C.volt} />
          <Stat
            value={latest && monthAgo ? `${latest.weight_kg - monthAgo.weight_kg >= 0 ? '+' : ''}${num(Math.round((latest.weight_kg - monthAgo.weight_kg) * 10) / 10)} kg` : '–'}
            label="vs a month ago"
          />
        </Row>
        {bwPoints.length > 1 ? (
          <LineChart points={bwPoints} format={(n) => n.toFixed(1)} xLabel={(x) => shortDate(new Date(x))} height={150} />
        ) : (
          <Text style={T.dim}>Log your weight now and then. It's used as the load for pull-ups, dips and other body-weight moves.</Text>
        )}
        <Button title="Log body weight" kind="secondary" icon="scale" onPress={() => setLogOpen(true)} />
      </Card>

      <BodyWeightModal visible={logOpen} onClose={() => setLogOpen(false)} last={latest?.weight_kg ?? null} />
    </Screen>
  );
}

function BodyWeightModal({ visible, onClose, last }: { visible: boolean; onClose: () => void; last: number | null }) {
  const [text, setText] = useState('');
  async function save() {
    const v = parseNum(text) ?? last;
    if (!v || v <= 0) return;
    await logBodyWeight(localDate(), v);
    setText('');
    onClose();
  }
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.dialog} onPress={() => {}}>
          <Text style={T.title}>Body weight today</Text>
          <Row gap={S.sm} style={{ justifyContent: 'center', paddingVertical: S.md }}>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={last != null ? num(last) : '75.0'}
              placeholderTextColor={C.textFaint}
              keyboardType="decimal-pad"
              autoFocus
              style={styles.big}
            />
            <Text style={[T.title, { color: C.textDim }]}>kg</Text>
          </Row>
          <Row>
            <Button title="Cancel" kind="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button title="Save" onPress={save} style={{ flex: 1 }} />
          </Row>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = sheet(() => ({
  navBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: C.backdrop, justifyContent: 'center', padding: S.xl },
  dialog: { backgroundColor: C.surface2, borderRadius: R.xl, padding: S.xl, gap: S.sm },
  big: { fontSize: 44, fontWeight: '800', color: C.text, minWidth: 140, textAlign: 'center', ...T.num },
}));
