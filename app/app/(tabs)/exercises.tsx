import { useEffect, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';

import { Text, View } from '@/components/Themed';
import { supabase } from '@/lib/supabase';
import type { Exercise } from '@/lib/types';

// Reads straight from Supabase for now, as an end-to-end check of auth + RLS.
// Once the sync layer is in, this reads the local copy instead.
export default function ExercisesScreen() {
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from('exercises')
      .select('*')
      .is('deleted_at', null)
      .eq('archived', false)
      .order('name')
      .then(({ data, error }) => {
        if (error) setError(error.message);
        else setExercises((data ?? []) as Exercise[]);
      });
  }, []);

  if (error) {
    return (
      <View style={styles.center}>
        <Text>{error}</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={exercises}
      keyExtractor={(e) => e.id}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Text style={styles.name}>{item.name}</Text>
          <Text style={styles.muscle}>{item.primary_muscle.replace('_', ' ')}</Text>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  row: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#8884' },
  name: { fontSize: 16 },
  muscle: { fontSize: 13, opacity: 0.6, marginTop: 2 },
});
