import { Tabs } from 'expo-router';
import { Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { C } from '@/lib/theme';

function tabIcon(name: IconName) {
  return function TabIcon({ color }: { color: import('react-native').ColorValue }) {
    return <Icon name={name} size={22} color={color} />;
  };
}

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  // On the web the default tab bar is too short once the iPhone home-bar space is added, which
  // clipped the labels. Give it a fixed content height plus that space.
  const webBar = Platform.OS === 'web' ? { height: 64 + insets.bottom, paddingTop: 4, paddingBottom: insets.bottom + 4 } : null;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.volt,
        tabBarInactiveTintColor: C.textFaint,
        tabBarStyle: { backgroundColor: C.bg, borderTopColor: C.border, borderTopWidth: StyleSheet.hairlineWidth, ...webBar },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: C.bg },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Today', tabBarIcon: tabIcon('dumbbell') }} />
      <Tabs.Screen name="history" options={{ title: 'History', tabBarIcon: tabIcon('history') }} />
      <Tabs.Screen name="exercises" options={{ title: 'Exercises', tabBarIcon: tabIcon('list') }} />
      <Tabs.Screen name="progress" options={{ title: 'Progress', tabBarIcon: tabIcon('chart') }} />
      <Tabs.Screen name="you" options={{ title: 'You', tabBarIcon: tabIcon('person') }} />
    </Tabs>
  );
}
