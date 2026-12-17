import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExerciseList } from '@/components/ExerciseList';
import { Button, Row } from '@/components/ui';
import { pickerOptions, resolvePick } from '@/lib/picker';
import { C, S, T, sheet } from '@/lib/theme';

export default function PickExercises() {
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<string[]>([]);
  const resolved = useRef(false);
  const opts = pickerOptions;

  // Swiping the modal away counts as cancel.
  useEffect(() => () => {
    if (!resolved.current) resolvePick({ ids: [], superset: false });
  }, []);

  function done(ids: string[], superset = false) {
    resolved.current = true;
    resolvePick({ ids, superset });
    router.back();
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: S.lg }}>
      <ExerciseList
        selected={new Set(selected)}
        bottomPad={140}
        header={
          <Row style={{ justifyContent: 'space-between' }}>
            <Pressable onPress={() => done([])} hitSlop={10}>
              <Text style={[T.body, { color: C.textDim }]}>Cancel</Text>
            </Pressable>
            <Text style={T.heading}>{opts.title}</Text>
            <Pressable onPress={() => router.push('/exercise/edit')} hitSlop={10}>
              <Text style={[T.body, { color: C.volt, fontWeight: '700' }]}>New</Text>
            </Pressable>
          </Row>
        }
        onPress={(e) => {
          if (!opts.multi) return done([e.id]);
          setSelected((s) => (s.includes(e.id) ? s.filter((x) => x !== e.id) : [...s, e.id]));
        }}
      />
      {opts.multi && selected.length ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + S.md }]}>
          {selected.length > 1 ? <Button title="Superset" kind="secondary" icon="link" onPress={() => done(selected, true)} style={{ flex: 1 }} /> : null}
          <Button title={`Add ${selected.length}`} onPress={() => done(selected)} style={{ flex: 1.4 }} />
        </View>
      ) : null}
    </View>
  );
}

const styles = sheet(() => ({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: S.sm, padding: S.lg, backgroundColor: C.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
}));
