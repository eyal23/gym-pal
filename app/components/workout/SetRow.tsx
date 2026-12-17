import * as Haptics from 'expo-haptics';
import { memo, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { num, parseNum, repRange } from '@/lib/format';
import type { SetRow as SetData } from '@/lib/repo';
import { PR_LABEL, type PrKind } from '@/lib/stats';
import { C, R, T, sheet } from '@/lib/theme';

export type Fields = { weight: boolean; reps: boolean; seconds: boolean; metres: boolean };

export function fieldsFor(tracking: string): Fields {
  return {
    weight: tracking === 'weight_reps' || tracking === 'weight_time',
    reps: tracking === 'weight_reps' || tracking === 'reps',
    seconds: tracking === 'time' || tracking === 'weight_time' || tracking === 'distance_time',
    metres: tracking === 'distance' || tracking === 'distance_time',
  };
}

export const TYPE_META: Record<string, { short: string; label: string; color: string }> = {
  warmup: { short: 'W', label: 'Warm-up', get color() { return C.warmup; } },
  normal: { short: '', label: 'Working set', get color() { return C.text; } },
  drop: { short: 'D', label: 'Drop set', get color() { return C.drop; } },
  failure: { short: 'F', label: 'To failure', get color() { return C.failure; } },
};

export function prevText(p: SetData | undefined, f: Fields, usesBw: boolean): string {
  if (!p) return '—';
  const parts: string[] = [];
  if (f.weight) {
    if (usesBw) parts.push(p.weight_kg ? `${p.weight_kg > 0 ? '+' : ''}${num(p.weight_kg)}` : 'BW');
    else if (p.weight_kg) parts.push(num(p.weight_kg));
  }
  if (f.reps && p.reps != null) parts.push(`${p.reps}`);
  if (f.metres && p.metres != null) parts.push(`${num(p.metres)}m`);
  if (f.seconds && p.seconds != null) parts.push(`${p.seconds}s`);
  return parts.join(' × ') || '—';
}

type Props = {
  set: SetData;
  label: string;
  fields: Fields;
  usesBw: boolean;
  prev?: SetData;
  placeholder: { weight: number | null; reps: number | null; seconds: number | null; metres: number | null };
  pr: PrKind | null;
  onToggle: (s: SetData, values: Partial<SetData>) => void;
  onChange: (id: string, patch: Partial<SetData>) => void;
  onMenu: (s: SetData) => void;
};

export const SetRowView = memo(function SetRowView({ set, label, fields, usesBw, prev, placeholder, pr, onToggle, onChange, onMenu }: Props) {
  const done = !!set.completed_at;
  const [w, setW] = useState(num(set.weight_kg));
  const [r, setR] = useState(set.reps != null ? String(set.reps) : '');
  const [sec, setSec] = useState(set.seconds != null ? String(set.seconds) : '');
  const [m, setM] = useState(num(set.metres));
  useEffect(() => setW(num(set.weight_kg)), [set.weight_kg]);
  useEffect(() => setR(set.reps != null ? String(set.reps) : ''), [set.reps]);
  useEffect(() => setSec(set.seconds != null ? String(set.seconds) : ''), [set.seconds]);
  useEffect(() => setM(num(set.metres)), [set.metres]);

  const meta = TYPE_META[set.set_type] ?? TYPE_META.normal;
  const target = repRange(set.target_reps_min, set.target_reps_max);
  // Target weight already shows as the pre-filled number, so only reps and RPE go here.
  const targetText = [target ? `${target} reps` : null, set.target_rpe != null ? `@${num(set.target_rpe)}` : null].filter(Boolean).join(' ');

  // How the logged reps compare with the target range.
  let verdict: 'under' | 'hit' | 'over' | null = null;
  if (done && set.reps != null && (set.target_reps_min != null || set.target_reps_max != null)) {
    if (set.target_reps_min != null && set.target_reps_min > set.reps) verdict = 'under';
    else if (set.target_reps_max != null && set.reps > set.target_reps_max) verdict = 'over';
    else verdict = 'hit';
  }

  function toggle() {
    if (done) return onToggle(set, { completed_at: null });
    const values: Partial<SetData> = { completed_at: new Date().toISOString() };
    if (fields.weight) values.weight_kg = parseNum(w) ?? placeholder.weight ?? (usesBw ? 0 : null);
    if (fields.reps) values.reps = parseNum(r) ?? placeholder.reps;
    if (fields.seconds) values.seconds = parseNum(sec) ?? placeholder.seconds;
    if (fields.metres) values.metres = parseNum(m) ?? placeholder.metres;
    if ((fields.reps && values.reps == null) || (fields.seconds && !fields.reps && values.seconds == null)) {
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onToggle(set, values);
  }

  const input = (value: string, set_: (s: string) => void, ph: number | null, commit: (n: number | null) => void, decimal: boolean) => (
    <TextInput
      value={value}
      onChangeText={set_}
      onEndEditing={() => commit(parseNum(value))}
      onBlur={() => commit(parseNum(value))}
      placeholder={ph != null ? num(ph) : '–'}
      placeholderTextColor={done ? C.textDim : C.textFaint}
      keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
      selectTextOnFocus
      style={[styles.input, done && styles.inputDone]}
    />
  );

  return (
    <View style={[styles.row, done && styles.rowDone]}>
      <Pressable onPress={() => onMenu(set)} style={styles.setCell} hitSlop={4}>
        <Text style={[styles.setLabel, { color: meta.color }]}>{label}</Text>
        {set.rpe != null ? <Text style={styles.rpe}>@{num(set.rpe)}</Text> : null}
      </Pressable>
      <View style={styles.prevCell}>
        <Text style={[styles.prev, T.num]} numberOfLines={1}>
          {prevText(prev, fields, usesBw)}
        </Text>
        {targetText ? (
          <Text style={styles.target} numberOfLines={1}>
            {targetText}
          </Text>
        ) : null}
      </View>
      {fields.weight ? input(w, setW, placeholder.weight, (n) => n !== set.weight_kg && onChange(set.id, { weight_kg: n }), true) : null}
      {fields.metres ? input(m, setM, placeholder.metres, (n) => n !== set.metres && onChange(set.id, { metres: n }), true) : null}
      {fields.reps ? input(r, setR, placeholder.reps, (n) => n !== set.reps && onChange(set.id, { reps: n == null ? null : Math.round(n) }), false) : null}
      {fields.seconds ? input(sec, setSec, placeholder.seconds, (n) => n !== set.seconds && onChange(set.id, { seconds: n == null ? null : Math.round(n) }), false) : null}
      <Pressable onPress={toggle} hitSlop={6} style={[styles.check, done && styles.checkDone]} accessibilityLabel={done ? 'Undo set' : 'Complete set'}>
        <Icon name="check" size={16} color={done ? C.voltInk : C.textFaint} />
      </Pressable>
      {pr || verdict ? (
        <View style={styles.flags} pointerEvents="none">
          {pr ? (
            <View style={[styles.flag, { backgroundColor: C.gold }]}>
              <Icon name="trophy" size={9} color="#2B1E00" />
              <Text style={[styles.flagText, { color: C.goldInk }]}>{PR_LABEL[pr]}</Text>
            </View>
          ) : null}
          {verdict === 'over' ? (
            <View style={[styles.flag, { backgroundColor: C.claude }]}>
              <Icon name="up" size={9} color="#160F2E" />
              <Text style={[styles.flagText, { color: C.claudeInk }]}>Above range</Text>
            </View>
          ) : verdict === 'under' ? (
            <View style={[styles.flag, { backgroundColor: C.warn }]}>
              <Text style={[styles.flagText, { color: C.goldInk }]}>Below range</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

export const COLS = { set: 34, check: 40, input: 64 };

const styles = sheet(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: 10, borderRadius: R.sm },
  rowDone: { backgroundColor: C.voltSoft },
  setCell: { width: COLS.set, alignItems: 'center' },
  setLabel: { fontSize: 15, fontWeight: '800', ...T.num },
  rpe: { fontSize: 10, color: C.textDim, fontWeight: '600' },
  prevCell: { flex: 1, minWidth: 0 },
  prev: { fontSize: 13, color: C.textDim },
  target: { fontSize: 11, color: C.claude, fontWeight: '600', marginTop: 1 },
  input: {
    width: COLS.input,
    height: 38,
    borderRadius: R.sm,
    backgroundColor: C.surface2,
    color: C.text,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    ...T.num,
  },
  inputDone: { backgroundColor: 'transparent' },
  check: { width: COLS.check, height: 34, borderRadius: R.sm, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  checkDone: { backgroundColor: C.volt },
  flags: { position: 'absolute', right: 10 + COLS.check + 8, top: -5, flexDirection: 'row', gap: 4 },
  flag: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6 },
  flagText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.2 },
}));
