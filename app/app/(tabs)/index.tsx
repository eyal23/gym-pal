import { StyleSheet } from 'react-native';

import { Text, View } from '@/components/Themed';

// Placeholder: today's planned session and "start empty workout" go here.
export default function WorkoutScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Today</Text>
      <Text>No planned session yet.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontSize: 22, fontWeight: '700' },
});
