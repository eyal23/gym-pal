import { useKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExerciseThumb } from '@/components/ExerciseThumb';
import { Icon } from '@/components/Icon';
import { ActionSheet, Button, Confirm, Row, type SheetAction } from '@/components/ui';
import { ElapsedClock } from '@/components/workout/ElapsedClock';
import { RestTimer } from '@/components/workout/RestTimer';
import { COLS, fieldsFor, SetRowView, TYPE_META } from '@/components/workout/SetRow';
import { getDb, useQuery , updateRow } from '@/lib/db';
import { clock, dayLabel, kg, num } from '@/lib/format';
import { MUSCLE_LABEL } from '@/lib/muscles';
import { pickExercises } from '@/lib/picker';
import {
  addExercises,
  addSet,
  deleteSet,
  deleteWorkout,
  finishWorkout,
  linkSuperset,
  moveExercise,
  previousSets,
  removeExercise,
  renameWorkout,
  replaceExercise,
  setWorkoutNotes,
  unlinkSuperset,
  updateSet,
  type SetRow,
} from '@/lib/repo';
import { prepareRestNotifications, startRest, stopRest } from '@/lib/rest';
import { addToBaseline, baselines, loadFacts, loadOf, prFor, type Baseline, type PrKind } from '@/lib/stats';
import { C, R, S, SUPERSET_COLORS, T, sheet } from '@/lib/theme';

type WE = {
  id: string;
  exercise_id: string;
  position: number;
  superset_group: number | null;
  rest_seconds: number | null;
  notes: string | null;
  name: string;
  primary_muscle: string;
  tracking_type: string;
  uses_bodyweight: number;
  sets: SetRow[];
  prev: SetRow[];
};

const REST_OPTIONS = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
const RPE_OPTIONS = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];

export default function WorkoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();

  const { data } = useQuery(
    async (db) => {
      const w = await db.getFirstAsync<{ id: string; name: string; started_at: string; finished_at: string | null; notes: string | null; planned_session_id: string | null; deleted_at: string | null }>(
        'SELECT id, name, started_at, finished_at, notes, planned_session_id, deleted_at FROM workouts WHERE id = ?',
        id
      );
      if (!w) return null;
      const exs = await db.getAllAsync<Omit<WE, 'sets' | 'prev'>>(
        `SELECT we.id, we.exercise_id, we.position, we.superset_group, we.rest_seconds, we.notes,
                e.name, e.primary_muscle, e.tracking_type, e.uses_bodyweight
         FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
         WHERE we.workout_id = ? AND we.deleted_at IS NULL ORDER BY we.position`,
        id
      );
      const out: WE[] = [];
      for (const e of exs) {
        const sets = await db.getAllAsync<SetRow>('SELECT * FROM sets WHERE workout_exercise_id = ? AND deleted_at IS NULL ORDER BY position', e.id);
        out.push({ ...e, sets, prev: await previousSets(db, e.exercise_id, w.started_at, w.id) });
      }
      const bw = await db.getFirstAsync<{ weight_kg: number }>(
        'SELECT weight_kg FROM body_weights WHERE deleted_at IS NULL ORDER BY measured_on DESC LIMIT 1'
      );
      return { w, exs: out, bodyWeight: bw?.weight_kg ?? null };
    },
    [id]
  );

  const editing = !!data?.w.finished_at;
  const exerciseKey = data?.exs.map((e) => e.exercise_id).join(',') ?? '';

  // Records before this workout, to flag new PRs as sets are ticked.
  const [base, setBase] = useState<Map<string, Baseline>>(new Map());
  useEffect(() => {
    if (!exerciseKey) return;
    let alive = true;
    (async () => {
      const db = getDb();
      const all = new Map<string, Baseline>();
      for (const exId of new Set(exerciseKey.split(','))) {
        const facts = await loadFacts(db, { exerciseId: exId });
        const before = facts.filter((f) => !data || f.started_at < data.w.started_at);
        const b = baselines(before, id).get(exId);
        if (b) all.set(exId, b);
      }
      if (alive) setBase(all);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exerciseKey, id]);

  const prs = useMemo(() => {
    const out = new Map<string, PrKind>();
    if (!data) return out;
    for (const e of data.exs) {
      const b0 = base.get(e.exercise_id);
      if (!b0) continue;
      const b: Baseline = { ...b0, repsAtLoad: b0.repsAtLoad.map((x) => ({ ...x })) };
      let best: { id: string; kind: PrKind; score: number } | null = null;
      for (const s of e.sets) {
        if (!s.completed_at || s.set_type === 'warmup') continue;
        const load = loadOf(!!e.uses_bodyweight, s.weight_kg, data.bodyWeight);
        const k = prFor(b0, load, s.reps);
        if (k) {
          const score = (k === 'weight' ? 3e6 : k === 'reps' ? 2e6 : 1e6) + (load ?? 0) * (s.reps ?? 0);
          if (!best || score > best.score) best = { id: s.id, kind: k, score };
        }
        addToBaseline(b, load, s.reps);
      }
      if (best) out.set(best.id, best.kind);
    }
    return out;
  }, [data, base]);

  useEffect(() => {
    if (data && !editing) prepareRestNotifications();
  }, [!!data, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const [menuFor, setMenuFor] = useState<WE | null>(null);
  const [setMenu, setSetMenu] = useState<{ s: SetRow; we: WE } | null>(null);
  const [restFor, setRestFor] = useState<WE | null>(null);
  const [supersetFor, setSupersetFor] = useState<WE | null>(null);
  const [confirm, setConfirm] = useState<null | 'finish' | 'discard' | 'empty'>(null);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  useEffect(() => {
    if (data) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- copies loaded data into editable form state
      setName(data.w.name);
      setNotes(data.w.notes ?? '');
    }
  }, [data?.w.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data === null || data?.w.deleted_at) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + S.xl, alignItems: 'center', gap: S.md }]}>
        <Text style={T.heading}>This workout is gone.</Text>
        <Button title="Back" kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }
  if (!data) return <View style={styles.screen} />;

  const { w, exs } = data;
  const doneSets = exs.reduce((n, e) => n + e.sets.filter((s) => s.completed_at).length, 0);
  const openSets = exs.reduce((n, e) => n + e.sets.filter((s) => !s.completed_at).length, 0);
  const volume = exs.reduce(
    (v, e) => v + e.sets.filter((s) => s.completed_at && s.set_type !== 'warmup').reduce((a, s) => a + (loadOf(!!e.uses_bodyweight, s.weight_kg, data.bodyWeight) ?? 0) * (s.reps ?? 0), 0),
    0
  );

  async function onToggle(we: WE, s: SetRow, values: Partial<SetRow>) {
    await updateSet(s.id, values);
    if (editing) return;
    if (!values.completed_at) return stopRest();
    // In a superset, rest only after the last exercise of the round.
    const group = we.superset_group;
    const members = group != null ? exs.filter((e) => e.superset_group === group) : [];
    const isLastInGroup = !members.length || members[members.length - 1].id === we.id;
    const nextOpen = we.sets.find((x) => !x.completed_at && x.id !== s.id);
    const nextLabel = !isLastInGroup ? '' : nextOpen ? we.name.replace(/ \(.*\)$/, '') : '';
    if (isLastInGroup) startRest(we.rest_seconds ?? 120, nextLabel);
    else stopRest();
  }

  async function finish() {
    setConfirm(null);
    stopRest();
    await finishWorkout(w.id);
    router.replace(`/summary/${w.id}`);
  }

  async function discard() {
    setConfirm(null);
    stopRest();
    await deleteWorkout(w.id);
    router.dismissAll();
  }

  const exerciseActions = (we: WE): SheetAction[] => {
    const i = exs.findIndex((e) => e.id === we.id);
    const acts: SheetAction[] = [
      { label: 'Exercise history', icon: 'history', onPress: () => router.push(`/exercise/${we.exercise_id}`) },
      { label: `Rest timer · ${clock(we.rest_seconds ?? 0)}`, icon: 'timer', onPress: () => setRestFor(we) },
    ];
    if (we.superset_group != null) acts.push({ label: 'Remove from superset', icon: 'link', onPress: () => unlinkSuperset(we.id) });
    else if (exs.length > 1) acts.push({ label: 'Superset with…', icon: 'link', onPress: () => setSupersetFor(we) });
    if (i > 0) acts.push({ label: 'Move up', icon: 'up', onPress: () => moveExercise(w.id, we.id, -1) });
    if (i < exs.length - 1) acts.push({ label: 'Move down', icon: 'arrowDown', onPress: () => moveExercise(w.id, we.id, 1) });
    acts.push({
      label: 'Replace exercise',
      icon: 'swap',
      onPress: async () => {
        const r = await pickExercises({ multi: false, title: 'Replace with' });
        if (r.ids[0]) await replaceExercise(we.id, r.ids[0]);
      },
    });
    acts.push({ label: 'Remove exercise', icon: 'trash', destructive: true, onPress: () => removeExercise(we.id) });
    return acts;
  };

  // Group consecutive exercises that share a superset number.
  const blocks: WE[][] = [];
  for (const e of exs) {
    const last = blocks[blocks.length - 1];
    if (last && e.superset_group != null && last[0].superset_group === e.superset_group) last.push(e);
    else blocks.push([e]);
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + S.sm }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.headerBtn}>
          <Icon name="down" size={20} color={C.textDim} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          {editing ? (
            <Text style={[T.dim, { fontWeight: '700' }]}>Editing · {dayLabel(w.started_at)}</Text>
          ) : (
            <ElapsedClock since={w.started_at} style={{ color: C.text, fontSize: 17, fontWeight: '800' }} />
          )}
          <Text style={T.small}>
            {doneSets} sets · {Math.round(volume).toLocaleString('en-US')} kg
          </Text>
        </View>
        {editing ? (
          <Button title="Done" small onPress={() => router.back()} />
        ) : (
          <Button title="Finish" small onPress={() => setConfirm(doneSets ? 'finish' : 'empty')} />
        )}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: 220, gap: S.lg }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 4 }}>
            <TextInput
              value={name}
              onChangeText={setName}
              onEndEditing={() => name.trim() && name !== w.name && renameWorkout(w.id, name.trim())}
              onBlur={() => name.trim() && name !== w.name && renameWorkout(w.id, name.trim())}
              style={[T.hero, { fontSize: 28, padding: 0 }]}
              placeholder="Workout name"
              placeholderTextColor={C.textFaint}
            />
            <TextInput
              value={notes}
              onChangeText={setNotes}
              onBlur={() => notes !== (w.notes ?? '') && setWorkoutNotes(w.id, notes)}
              placeholder="Add a note"
              placeholderTextColor={C.textFaint}
              style={[T.dim, { padding: 0 }]}
              multiline
            />
          </View>

          {blocks.map((block) => {
            const group = block[0].superset_group;
            const color = group != null && block.length > 1 ? SUPERSET_COLORS[(group - 1) % SUPERSET_COLORS.length] : null;
            return (
              <View key={block[0].id} style={color ? [styles.superset, { borderLeftColor: color }] : null}>
                {color ? <Text style={[T.label, { color, marginLeft: S.md, marginBottom: 6 }]}>Superset</Text> : null}
                <View style={{ gap: color ? S.sm : 0 }}>
                  {block.map((we) => (
                    <ExerciseCard
                      key={we.id}
                      we={we}
                      prs={prs}
                      bodyWeight={data.bodyWeight}
                      onMenu={() => setMenuFor(we)}
                      onRest={() => setRestFor(we)}
                      onToggle={(s, v) => onToggle(we, s, v)}
                      onSetMenu={(s) => setSetMenu({ s, we })}
                    />
                  ))}
                </View>
              </View>
            );
          })}

          <Button
            title="Add exercises"
            kind="secondary"
            icon="plus"
            onPress={async () => {
              const r = await pickExercises({ multi: true });
              if (r.ids.length) await addExercises(w.id, r.ids, r.superset);
            }}
          />
          {editing ? (
            <Button title="Delete workout" kind="ghost" onPress={() => setConfirm('discard')} style={{ marginTop: S.md }} />
          ) : (
            <Button title="Cancel workout" kind="ghost" onPress={() => setConfirm('discard')} style={{ marginTop: S.md }} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {!editing ? <RestTimer /> : null}
      {!editing && Platform.OS !== 'web' ? <KeepAwake /> : null}

      <ActionSheet visible={!!menuFor} title={menuFor?.name} actions={menuFor ? exerciseActions(menuFor) : []} onClose={() => setMenuFor(null)} />

      <ActionSheet visible={!!restFor} title="Rest after each set" onClose={() => setRestFor(null)}
        actions={REST_OPTIONS.map((sec) => ({
          label: sec ? clock(sec) : 'Off',
          active: restFor?.rest_seconds === sec,
          onPress: () => restFor && updateRow('workout_exercises', restFor.id, { rest_seconds: sec }),
        }))}
      />

      <ActionSheet visible={!!supersetFor} title="Superset with" onClose={() => setSupersetFor(null)}
        actions={exs
          .filter((e) => e.id !== supersetFor?.id)
          .map((e) => ({ label: e.name, icon: 'link' as const, onPress: () => supersetFor && linkSuperset(w.id, supersetFor.id, e.id) }))}
      />

      <ActionSheet
        visible={!!setMenu}
        title={setMenu ? `${setMenu.we.name} · set ${setMenu.s.position}` : ''}
        onClose={() => setSetMenu(null)}
        actions={
          setMenu
            ? [
                ...(['normal', 'warmup', 'drop', 'failure'] as const).map((t) => ({
                  label: TYPE_META[t].label,
                  active: setMenu.s.set_type === t,
                  onPress: () => updateSet(setMenu.s.id, { set_type: t }),
                })),
                { label: 'Delete set', icon: 'trash' as const, destructive: true, onPress: () => deleteSet(setMenu.s.id) },
              ]
            : []
        }>
        {setMenu ? (
          <View style={{ paddingHorizontal: S.lg, paddingBottom: S.sm, gap: S.sm }}>
            <Text style={T.label}>RPE (optional)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {RPE_OPTIONS.map((r) => {
                const active = setMenu.s.rpe === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => {
                      updateSet(setMenu.s.id, { rpe: active ? null : r });
                      setSetMenu(null);
                    }}
                    style={[styles.rpeChip, active && { backgroundColor: C.volt }]}>
                    <Text style={{ color: active ? C.voltInk : C.text, fontWeight: '700' }}>{num(r)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </ActionSheet>

      <Confirm
        visible={confirm === 'finish'}
        title="Finish workout?"
        body={openSets ? `${openSets} unticked ${openSets === 1 ? 'set' : 'sets'} will be dropped.` : `${doneSets} sets logged. Nice work.`}
        confirmLabel="Finish"
        onConfirm={finish}
        onCancel={() => setConfirm(null)}
      />
      <Confirm
        visible={confirm === 'empty'}
        title="No sets ticked yet"
        body="Tick the sets you did, or cancel the workout."
        confirmLabel="Cancel workout"
        destructive
        onConfirm={discard}
        onCancel={() => setConfirm(null)}
      />
      <Confirm
        visible={confirm === 'discard'}
        title={editing ? 'Delete this workout?' : 'Cancel this workout?'}
        body="Everything logged in it will be removed."
        confirmLabel={editing ? 'Delete' : 'Cancel workout'}
        destructive
        onConfirm={discard}
        onCancel={() => setConfirm(null)}
      />
    </View>
  );
}

function ExerciseCard({
  we,
  prs,
  bodyWeight,
  onMenu,
  onRest,
  onToggle,
  onSetMenu,
}: {
  we: WE;
  prs: Map<string, PrKind>;
  bodyWeight: number | null;
  onMenu: () => void;
  onRest: () => void;
  onToggle: (s: SetRow, v: Partial<SetRow>) => void;
  onSetMenu: (s: SetRow) => void;
}) {
  const fields = fieldsFor(we.tracking_type);
  const usesBw = !!we.uses_bodyweight;
  const prevWarm = we.prev.filter((p) => p.set_type === 'warmup');
  const prevWork = we.prev.filter((p) => p.set_type !== 'warmup');
  let wi = 0;
  let ni = 0;

  return (
    <View style={styles.card}>
      <Row style={{ paddingHorizontal: S.md, paddingTop: S.md }}>
        <Pressable onPress={() => router.push(`/exercise/${we.exercise_id}`)} hitSlop={4}>
          <ExerciseThumb name={we.name} muscle={we.primary_muscle} size={40} />
        </Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/exercise/${we.exercise_id}`)}>
          <Text style={[T.heading, { color: C.text }]} numberOfLines={1}>
            {we.name}
          </Text>
          <Text style={T.small}>
            {MUSCLE_LABEL[we.primary_muscle] ?? we.primary_muscle}
            {usesBw ? ` · body weight ${bodyWeight != null ? kg(bodyWeight) : 'not logged'}` : ''}
          </Text>
        </Pressable>
        <Pressable onPress={onRest} style={styles.restChip} hitSlop={6}>
          <Icon name="timer" size={13} color={C.textDim} />
          <Text style={[T.small, T.num, { fontWeight: '700' }]}>{we.rest_seconds ? clock(we.rest_seconds) : 'Off'}</Text>
        </Pressable>
        <Pressable onPress={onMenu} hitSlop={8} style={{ padding: 4 }}>
          <Icon name="more" size={20} color={C.textDim} />
        </Pressable>
      </Row>
      {we.notes ? (
        <View style={styles.note}>
          <Icon name="sparkles" size={12} color={C.claude} />
          <Text style={[T.small, { color: C.claude, flex: 1 }]}>{we.notes}</Text>
        </View>
      ) : null}
      <View style={styles.colHead}>
        <Text style={[styles.colText, { width: COLS.set, textAlign: 'center' }]}>Set</Text>
        <Text style={[styles.colText, { flex: 1 }]}>Previous</Text>
        {fields.weight ? <Text style={[styles.colText, styles.colInput]}>{usesBw ? '+kg' : 'kg'}</Text> : null}
        {fields.metres ? <Text style={[styles.colText, styles.colInput]}>m</Text> : null}
        {fields.reps ? <Text style={[styles.colText, styles.colInput]}>Reps</Text> : null}
        {fields.seconds ? <Text style={[styles.colText, styles.colInput]}>Sec</Text> : null}
        <View style={{ width: COLS.check }} />
      </View>
      <View style={{ paddingHorizontal: 0, gap: 2 }}>
        {we.sets.map((s) => {
          const warm = s.set_type === 'warmup';
          const idx = warm ? wi++ : ni++;
          const prev = warm ? prevWarm[idx] : prevWork[idx] ?? prevWork[prevWork.length - 1];
          const label = warm ? 'W' : TYPE_META[s.set_type]?.short || String(idx + 1);
          let reps = prev?.reps ?? null;
          if (s.target_reps_min != null || s.target_reps_max != null) {
            const lo = s.target_reps_min ?? s.target_reps_max!;
            const hi = s.target_reps_max ?? s.target_reps_min!;
            reps = reps == null ? hi : Math.min(hi, Math.max(lo, reps));
          }
          const placeholder = {
            weight: s.target_weight_kg ?? prev?.weight_kg ?? null,
            reps,
            seconds: prev?.seconds ?? null,
            metres: prev?.metres ?? null,
          };
          return (
            <SetRowView
              key={s.id}
              set={s}
              label={label}
              fields={fields}
              usesBw={usesBw}
              prev={prev}
              placeholder={placeholder}
              pr={prs.get(s.id) ?? null}
              onToggle={onToggle}
              onChange={(id, patch) => updateSet(id, patch)}
              onMenu={onSetMenu}
            />
          );
        })}
      </View>
      <Pressable onPress={() => addSet(we.id)} style={styles.addSet}>
        <Icon name="plus" size={14} color={C.textDim} />
        <Text style={[T.dim, { fontWeight: '700' }]}>Add set</Text>
      </Pressable>
    </View>
  );
}

const styles = sheet(() => ({
  screen: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: S.lg, paddingBottom: S.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  headerBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: C.surface, borderRadius: R.lg, gap: S.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border, paddingBottom: 4 },
  superset: { borderLeftWidth: 3, paddingLeft: S.sm, borderRadius: 2 },
  restChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: R.pill, backgroundColor: C.surface2 },
  note: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', marginHorizontal: S.md, padding: S.sm, borderRadius: R.sm, backgroundColor: C.claudeSoft },
  colHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, marginTop: 2 },
  colText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, color: C.textFaint, textTransform: 'uppercase' },
  colInput: { width: COLS.input, textAlign: 'center' },
  addSet: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, marginHorizontal: S.md, marginBottom: S.sm, borderRadius: R.sm, backgroundColor: C.surface2 },
  rpeChip: { width: 46, height: 40, borderRadius: R.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface3 },
}));

// Keeps the screen on during a live workout (native only; browsers may refuse a wake lock).
function KeepAwake() {
  useKeepAwake();
  return null;
}
