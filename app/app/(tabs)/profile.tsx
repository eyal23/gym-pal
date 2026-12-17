import { Pressable, StyleSheet } from 'react-native';

import { Text, View } from '@/components/Themed';
import { supabase } from '@/lib/supabase';

// Placeholder: body weight log, training profile, Strong import status.
export default function ProfileScreen() {
  return (
    <View style={styles.container}>
      <Pressable onPress={() => supabase.auth.signOut()}>
        <Text style={styles.link}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  link: { color: '#2f95dc', fontSize: 16 },
});
