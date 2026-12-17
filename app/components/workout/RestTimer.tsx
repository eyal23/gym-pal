import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { clock } from '@/lib/format';
import { adjustRest, stopRest, useRest } from '@/lib/rest';
import { C, R, S, T, sheet } from '@/lib/theme';

export function RestTimer() {
  const rest = useRest();
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!rest) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [rest]);
  if (!rest) return null;
  const left = Math.max(0, (rest.endsAt - now) / 1000);
  const frac = Math.min(1, left / rest.total);
  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom + S.sm }]}>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${frac * 100}%` }]} />
      </View>
      <View style={styles.row}>
        <Pressable onPress={() => adjustRest(-15)} style={styles.adj} hitSlop={6}>
          <Text style={styles.adjText}>−15</Text>
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={[T.label, { color: C.textDim }]}>Rest{rest.label ? ` · next ${rest.label}` : ''}</Text>
          <Text style={[styles.time, T.num]}>{clock(Math.ceil(left))}</Text>
        </View>
        <Pressable onPress={() => adjustRest(15)} style={styles.adj} hitSlop={6}>
          <Text style={styles.adjText}>+15</Text>
        </Pressable>
        <Pressable onPress={stopRest} style={[styles.adj, { backgroundColor: C.volt }]} hitSlop={6}>
          <Icon name="skip" size={16} color={C.voltInk} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = sheet(() => ({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: C.surface2, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, paddingTop: 0, overflow: 'hidden', borderTopWidth: 1, borderColor: C.border },
  track: { height: 4, backgroundColor: C.surface3 },
  fill: { height: 4, backgroundColor: C.volt },
  row: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingHorizontal: S.lg, paddingTop: S.md },
  time: { fontSize: 34, fontWeight: '800', color: C.text, letterSpacing: -1 },
  adj: { width: 52, height: 44, borderRadius: R.md, backgroundColor: C.surface3, alignItems: 'center', justifyContent: 'center' },
  adjText: { color: C.text, fontWeight: '700', fontSize: 15 },
}));
