import { StyleSheet } from 'react-native';

import { Text, View } from '@/components/Themed';

// Placeholder: list of past workouts (including imported Strong history).
export default function HistoryScreen() {
  return (
    <View style={styles.container}>
      <Text>Workout history will show here.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
