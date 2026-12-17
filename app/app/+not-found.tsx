import { Link, Stack } from 'expo-router';
import { Text, View } from 'react-native';

import { C, T } from '@/lib/theme';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: C.bg }}>
        <Text style={T.title}>This screen doesn't exist.</Text>
        <Link href="/" style={{ color: C.volt, fontSize: 16 }}>
          Go to Today
        </Link>
      </View>
    </>
  );
}
