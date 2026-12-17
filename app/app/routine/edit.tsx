import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { ActionSheet, Button, Field, Row, type SheetAction } from '@/components/ui';
import { TYPE_META } from '@/components/workout/SetRow';
import { getDb } from '@/lib/db';
import { clock, num, parseNum } from '@/lib/format';
import { pickExercises } from '@/lib/picker';
import { loadRoutineDraft, saveRoutine, type DraftExercise, type DraftRoutine, type DraftSet } from '@/lib/repo';
import { C, R, S, SUPERSET_COLORS, T, sheet } from '@/lib/theme';

const TYPES = ['normal', 'warmup', 'drop', 'failure'];
const REST = [null, 60, 90, 120, 150, 180, 240];
const newSet = (from?: DraftSet): DraftSet => ({
  set_type: from && from.set_type !== 'warmup' ? from.set_type : 'normal',
  target_reps_min: from?.target_reps_min ?? 8,
  target_reps_max: from?.target_reps_max ?? 12,
  target_weight_kg: from?.target_weight_kg ?? null,
  target_rpe: from?.target_rpe ?? null,
});

export default function EditRoutine() {
  const { id, copy } = useLocalSearchParams<{ id?: string; copy?: string }>();
  const [draft, setDraft] = useState<DraftRoutine>({ name: '', folder: null, notes: null, exercises: [] });
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [restFor, setRestFor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const src = id ?? copy;
    if (!src) return;
    loadRoutineDraft(getDb(), src).then((d) => {
      if (!d) return;
      if (copy)
        setDraft({
          name: `${d.name} (copy)`,
          folder: d.folder,
          notes: d.notes,
          exercises: d.exercises.map((e) => ({ ...e, id: undefined, sets: e.sets.map((s) => ({ ...s, id: undefined })) })),
        });
      else setDraft(d);
    });
  }, [id, copy]);

  // Exercise names for display.
  const exKey = draft.exercises.map((e) => e.exercise_id).join(',');
  useEffect(() => {
    const ids = [...new Set(draft.exercises.map((e) => e.exercise_id))];
    if (!ids.length) return;
    getDb()
      .getAllAsync<{ id: string; name: string }>(`SELECT id, name FROM exercises WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)
      .then((rows) => setNames(new Map(rows.map((r) => [r.id, r.name]))));
  }, [exKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const setEx = (i: number, f: (e: DraftExercise) => DraftExercise) =>
    setDraft((d) => ({ ...d, exercises: d.exercises.map((e, j) => (j === i ? f(e) : e)) }));
  const setSet = (i: number, k: number, patch: Partial<DraftSet>) => setEx(i, (e) => ({ ...e, sets: e.sets.map((s, j) => (j === k ? { ...s, ...patch } : s)) }));

  async function add() {
    const r = await pickExercises({ multi: true });
    if (!r.ids.length) return;
    setDraft((d) => {
      const g = r.superset && r.ids.length > 1 ? Math.max(0, ...d.exercises.map((e) => e.superset_group ?? 0)) + 1 : null;
      return {
        ...d,
        exercises: [
          ...d.exercises,
          ...r.ids.map((exId) => ({ exercise_id: exId, superset_group: g, rest_seconds_override: null, notes: null, sets: [newSet(), newSet(), newSet()] })),
        ],
      };
    });
  }

  async function save() {
    if (!draft.name.trim()) return setError('Give the routine a name.');
    setSaving(true);
    const rid = await saveRoutine({ ...draft, id: id, name: draft.name.trim(), folder: draft.folder?.trim() || null, notes: draft.notes?.trim() || null });
    setSaving(false);
    if (id) router.back();
    else router.replace(`/routine/${rid}`);
  }

  function actions(i: number): SheetAction[] {
    const e = draft.exercises[i];
    const acts: SheetAction[] = [{ label: `Rest timer · ${e.rest_seconds_override != null ? clock(e.rest_seconds_override) : 'default'}`, icon: 'timer', onPress: () => setRestFor(i) }];
    if (e.superset_group != null) acts.push({ label: 'Remove from superset', icon: 'link', onPress: () => setEx(i, (x) => ({ ...x, superset_group: null })) });
    else if (i < draft.exercises.length - 1)
      acts.push({
        label: 'Superset with next exercise',
        icon: 'link',
        onPress: () =>
          setDraft((d) => {
            const next = d.exercises[i + 1];
            const g = next.superset_group ?? Math.max(0, ...d.exercises.map((x) => x.superset_group ?? 0)) + 1;
            return { ...d, exercises: d.exercises.map((x, j) => (j === i || j === i + 1 ? { ...x, superset_group: g } : x)) };
          }),
      });
    if (i > 0)
      acts.push({ label: 'Move up', icon: 'up', onPress: () => setDraft((d) => ({ ...d, exercises: swap(d.exercises, i, i - 1) })) });
    if (i < draft.exercises.length - 1)
      acts.push({ label: 'Move down', icon: 'arrowDown', onPress: () => setDraft((d) => ({ ...d, exercises: swap(d.exercises, i, i + 1) })) });
    acts.push({ label: 'Remove', icon: 'trash', destructive: true, onPress: () => setDraft((d) => ({ ...d, exercises: d.exercises.filter((_, j) => j !== i) })) });
    return acts;
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: id ? 'Edit routine' : 'New routine',
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10}>
              <Text style={{ color: C.textDim, fontSize: 16 }}>Cancel</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable onPress={save} hitSlop={10} disabled={saving}>
              <Text style={{ color: C.volt, fontSize: 16, fontWeight: '700' }}>Save</Text>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: S.lg, gap: S.lg, paddingBottom: 80 }} keyboardShouldPersistTaps="handled">
          <Field label="Name" value={draft.name} onChangeText={(name) => setDraft((d) => ({ ...d, name }))} placeholder="e.g. Upper A" />
          {error ? <Text style={{ color: C.danger }}>{error}</Text> : null}
          <Row gap={S.md}>
            <View style={{ flex: 1 }}>
              <Field label="Folder" value={draft.folder ?? ''} onChangeText={(folder) => setDraft((d) => ({ ...d, folder }))} placeholder="Optional" />
            </View>
          </Row>
          <Field label="Notes" value={draft.notes ?? ''} onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))} placeholder="Optional" multiline />

          {draft.exercises.map((e, i) => {
            const color = e.superset_group != null ? SUPERSET_COLORS[(e.superset_group - 1) % SUPERSET_COLORS.length] : null;
            let n = 0;
            return (
              <View key={`${e.exercise_id}-${i}`} style={[styles.card, color ? { borderLeftWidth: 3, borderLeftColor: color } : null]}>
                <Row>
                  <View style={{ flex: 1 }}>
                    <Text style={T.heading}>{names.get(e.exercise_id) ?? '…'}</Text>
                    {color ? <Text style={[T.label, { color }]}>Superset</Text> : null}
                  </View>
                  <Pressable onPress={() => setMenuFor(i)} hitSlop={8}>
                    <Icon name="more" size={20} color={C.textDim} />
                  </Pressable>
                </Row>
                <Row gap={8} style={{ paddingHorizontal: 2 }}>
                  <Text style={[styles.col, { width: 30 }]}>Set</Text>
                  <Text style={[styles.col, { flex: 1 }]}>Reps (min–max)</Text>
                  <Text style={[styles.col, { width: 62, textAlign: 'center' }]}>kg</Text>
                  <Text style={[styles.col, { width: 46, textAlign: 'center' }]}>RPE</Text>
                  <View style={{ width: 22 }} />
                </Row>
                {e.sets.map((s, k) => {
                  const meta = TYPE_META[s.set_type] ?? TYPE_META.normal;
                  const label = meta.short || String(++n);
                  return (
                    <Row key={k} gap={8}>
                      <Pressable
                        onPress={() => setSet(i, k, { set_type: TYPES[(TYPES.indexOf(s.set_type) + 1) % TYPES.length] })}
                        style={styles.typeBtn}>
                        <Text style={{ color: meta.color, fontWeight: '800' }}>{label}</Text>
                      </Pressable>
                      <Row gap={4} style={{ flex: 1 }}>
                        <NumInput value={s.target_reps_min} onChange={(v) => setSet(i, k, { target_reps_min: v })} />
                        <Text style={T.dim}>–</Text>
                        <NumInput value={s.target_reps_max} onChange={(v) => setSet(i, k, { target_reps_max: v })} />
                      </Row>
                      <NumInput value={s.target_weight_kg} onChange={(v) => setSet(i, k, { target_weight_kg: v })} width={62} decimal />
                      <NumInput value={s.target_rpe} onChange={(v) => setSet(i, k, { target_rpe: v })} width={46} decimal />
                      <Pressable onPress={() => setEx(i, (x) => ({ ...x, sets: x.sets.filter((_, j) => j !== k) }))} hitSlop={6} style={{ width: 22, alignItems: 'center' }}>
                        <Icon name="close" size={14} color={C.textFaint} />
                      </Pressable>
                    </Row>
                  );
                })}
                <Pressable onPress={() => setEx(i, (x) => ({ ...x, sets: [...x.sets, newSet(x.sets[x.sets.length - 1])] }))} style={styles.addSet}>
                  <Icon name="plus" size={13} color={C.textDim} />
                  <Text style={[T.dim, { fontWeight: '700' }]}>Add set</Text>
                </Pressable>
                <Text style={[T.small, { color: C.textFaint }]}>Tap a set number to switch between working, warm-up, drop and failure.</Text>
              </View>
            );
          })}
          <Button title="Add exercises" kind="secondary" icon="plus" onPress={add} />
        </ScrollView>
      </KeyboardAvoidingView>
      <ActionSheet visible={menuFor != null} onClose={() => setMenuFor(null)} actions={menuFor != null ? actions(menuFor) : []} />
      <ActionSheet
        visible={restFor != null}
        title="Rest after each set"
        onClose={() => setRestFor(null)}
        actions={REST.map((r) => ({
          label: r == null ? 'Use default' : clock(r),
          active: restFor != null && draft.exercises[restFor]?.rest_seconds_override === r,
          onPress: () => restFor != null && setEx(restFor, (x) => ({ ...x, rest_seconds_override: r })),
        }))}
      />
    </>
  );
}

function NumInput({ value, onChange, width = 44, decimal }: { value: number | null; onChange: (v: number | null) => void; width?: number; decimal?: boolean }) {
  const [text, setText] = useState(num(value));
  // eslint-disable-next-line react-hooks/set-state-in-effect -- copies loaded data into editable form state
  useEffect(() => setText(num(value)), [value]);
  return (
    <TextInput
      value={text}
      onChangeText={setText}
      onBlur={() => onChange(parseNum(text))}
      onEndEditing={() => onChange(parseNum(text))}
      keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
      placeholder="–"
      placeholderTextColor={C.textFaint}
      selectTextOnFocus
      style={[styles.input, { width }]}
    />
  );
}

function swap<T>(xs: T[], a: number, b: number): T[] {
  const c = [...xs];
  [c[a], c[b]] = [c[b], c[a]];
  return c;
}

const styles = sheet(() => ({
  card: { backgroundColor: C.surface, borderRadius: R.lg, padding: S.md, gap: S.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  col: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, color: C.textFaint, textTransform: 'uppercase' },
  typeBtn: { width: 30, height: 34, borderRadius: R.sm, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  input: { height: 34, borderRadius: R.sm, backgroundColor: C.surface2, color: C.text, textAlign: 'center', fontSize: 15, fontWeight: '700' },
  addSet: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: R.sm, backgroundColor: C.surface2 },
}));
