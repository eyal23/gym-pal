// Checklist of exercises a gym doesn't have yet: tick the ones you remember it has, then save.
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ExerciseList } from '@/components/ExerciseList';
import { Button, Row } from '@/components/ui';
import { useQuery } from '@/lib/db';
import { addGymExercises } from '@/lib/repo';
import { C, S, T, sheet } from '@/lib/theme';

export default function AddGymExercises() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const { data } = useQuery(
    async (db) => {
      const gym = await db.getFirstAsync<{ name: string }>('SELECT name FROM gyms WHERE id = ?', id);
      const have = await db.getAllAsync<{ exercise_id: string }>('SELECT exercise_id FROM gym_exercises WHERE gym_id = ? AND deleted_at IS NULL', id);
      return { name: gym?.name ?? 'this gym', have: have.map((r) => r.exercise_id) };
    },
    [id]
  );
  // Keep the list steady while ticking: only exercises the gym had when the screen opened are hidden.
  const [exclude, setExclude] = useState<Set<string> | null>(null);
  if (data && !exclude) setExclude(new Set(data.have));
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  async function save() {
    setSaving(true);
    await addGymExercises(id, selected);
    router.back();
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: S.lg }}>
      {exclude ? (
        <ExerciseList
          selected={selectedSet}
          exclude={exclude}
          bottomPad={140}
          emptyText="Nothing left to tick."
          header={
            <View style={{ gap: S.sm }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Pressable onPress={() => router.back()} hitSlop={10}>
                  <Text style={[T.body, { color: C.textDim }]}>Cancel</Text>
                </Pressable>
                <Text style={T.heading} numberOfLines={1}>
                  {data?.name}
                </Text>
                <Pressable onPress={() => router.push('/exercise/edit')} hitSlop={10}>
                  <Text style={[T.body, { color: C.volt, fontWeight: '700' }]}>New</Text>
                </Pressable>
              </Row>
              <Text style={T.dim}>Tick every exercise or machine you remember this gym has. The ones already in it are hidden.</Text>
            </View>
          }
          onPress={(e) => setSelected((s) => (s.includes(e.id) ? s.filter((x) => x !== e.id) : [...s, e.id]))}
        />
      ) : null}
      {selected.length ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + S.md }]}>
          <Button title={`Add ${selected.length} to ${data?.name ?? 'gym'}`} icon="check" loading={saving} onPress={save} style={{ flex: 1 }} />
        </View>
      ) : null}
    </View>
  );
}

const styles = sheet(() => ({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: S.sm, padding: S.lg, backgroundColor: C.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
}));
