import { StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Row } from '@/components/ui';
import { TYPE_META } from '@/components/workout/SetRow';
import { kg, num } from '@/lib/format';
import type { SetRow } from '@/lib/repo';
import { PR_LABEL } from '@/lib/stats';
import { C, R, T, sheet } from '@/lib/theme';

export function SetLine({ s, index, usesBw }: { s: SetRow & { pr?: string }; index: number; usesBw: boolean }) {
  const meta = TYPE_META[s.set_type] ?? TYPE_META.normal;
  const parts: string[] = [];
  if (usesBw) parts.push(s.weight_kg ? `BW ${s.weight_kg > 0 ? '+' : '−'} ${kg(Math.abs(s.weight_kg))}` : 'BW');
  else if (s.weight_kg) parts.push(kg(s.weight_kg));
  if (s.reps != null) parts.push(`${s.reps} reps`);
  if (s.metres != null) parts.push(`${num(s.metres)} m`);
  if (s.seconds != null) parts.push(`${s.seconds}s`);
  const target = s.target_reps_min != null || s.target_reps_max != null ? `target ${s.target_reps_min ?? ''}${s.target_reps_max != null && s.target_reps_max !== s.target_reps_min ? `–${s.target_reps_max}` : ''}` : null;
  return (
    <Row gap={10}>
      <Text style={[styles.setIdx, { color: meta.color }]}>{meta.short || index + 1}</Text>
      <Text style={[T.body, T.num, { flex: 1 }]}>
        {parts.join(' × ')}
        {s.rpe != null ? <Text style={{ color: C.textDim }}> @{num(s.rpe)}</Text> : null}
        {target ? <Text style={{ color: C.claude, fontSize: 12 }}>  {target}</Text> : null}
      </Text>
      {s.pr ? (
        <View style={styles.pr}>
          <Icon name="trophy" size={10} color={C.gold} />
          <Text style={{ color: C.gold, fontSize: 11, fontWeight: '800' }}>{PR_LABEL[s.pr as keyof typeof PR_LABEL]}</Text>
        </View>
      ) : null}
    </Row>
  );
}

const styles = sheet(() => ({
  setIdx: { width: 18, textAlign: 'center', fontWeight: '800', fontSize: 13 },
  pr: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.goldSoft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: R.pill },
}));
