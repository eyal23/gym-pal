import { DarkTheme, DefaultTheme, router, Slot, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DbGate } from '@/components/DbGate';
import { getMeta, onLocalWrite, setMeta, setUserId, wipeLocal } from '@/lib/db';
import { isDemo, loadDemoData } from '@/lib/demo';
import { returnedFromGoogle } from '@/lib/googleHealth';
import { loadSettings } from '@/lib/settings';
import { getSyncState, loadSyncMeta, scheduleSync, syncNow } from '@/lib/sync';
import { ensureProfile } from '@/lib/repo';
import { C, isDarkTheme, LIVE_THEME, onThemeChange, themeVersion } from '@/lib/theme';
import { useSession } from '@/lib/useSession';

export { ErrorBoundary } from 'expo-router';

SplashScreen.preventAutoHideAsync();

let googleReturnShown = false;

// The Claude connector's sign-in consent page (app/oauth/consent.tsx) opens in a browser tab, often
// for someone who never opened the app there. It needs only Supabase Auth, so it skips the local
// database and sync entirely.
const isOAuthConsent =
  Platform.OS === 'web' && typeof window !== 'undefined' && /\/oauth\/consent\/?$/.test(window.location.pathname);

function navTheme() {
  const base = isDarkTheme() ? DarkTheme : DefaultTheme;
  return { ...base, colors: { ...base.colors, background: C.bg, card: C.bg, text: C.text, border: C.border, primary: C.volt } };
}

export default function RootLayout() {
  useThemeVersion(); // re-render the nav theme and status bar on change
  useEffect(() => {
    if (isOAuthConsent) SplashScreen.hideAsync();
  }, []);
  if (isOAuthConsent)
    return (
      <SafeAreaProvider>
        <ThemeProvider value={navTheme()}>
          <StatusBar style={isDarkTheme() ? 'light' : 'dark'} />
          <Slot />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  return (
    <SafeAreaProvider>
      <ThemeProvider value={navTheme()}>
        <StatusBar style={isDarkTheme() ? 'light' : 'dark'} />
        <DbGate name={isDemo ? 'gympal-demo.db' : 'gympal.db'}>
          <App />
        </DbGate>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function useThemeVersion() {
  const [version, setVersion] = useState(themeVersion());
  useEffect(() => onThemeChange(() => setVersion(themeVersion())), []);
  return version;
}

function App() {
  // On native a theme change remounts the screens (not the database) so every screen picks up the
  // new colours. On the web the colours are CSS variables, so nothing needs to remount.
  const themeV = useThemeVersion();
  const { session, loading, recovery, clearRecovery } = useSession();
  const uid = session?.user.id ?? null;
  const [readyFor, setReadyFor] = useState<string | null>(null);

  // Once signed in: make sure the local copy belongs to this user, then sync.
  useEffect(() => {
    if (!uid) {
      setUserId(null);
      return;
    }
    let alive = true;
    (async () => {
      let id = uid;
      if (isDemo) id = await loadDemoData();
      else {
        const owner = await getMeta('owner');
        if (owner && owner !== uid) await wipeLocal();
        await setMeta('owner', uid);
      }
      setUserId(id);
      await loadSettings();
      await loadSyncMeta();
      if (alive) setReadyFor(uid);
      onLocalWrite(() => scheduleSync());
      await syncNow();
      // A brand-new account has no profile row yet; create one once we know the server has none.
      if (!isDemo && getSyncState().status === 'idle') await ensureProfile();
    })();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && syncNow());
    return () => {
      alive = false;
      sub.remove();
    };
  }, [uid]);

  const ready = !loading && (!uid || readyFor === uid);
  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  // Opened from a "reset password" email: go straight to choosing a new password.
  useEffect(() => {
    if (ready && session && recovery) {
      clearRecovery();
      router.push('/password');
    }
  }, [ready, session, recovery, clearRecovery]);
  // Back from the Google Health sign-in: show the result on the You tab.
  useEffect(() => {
    if (ready && session && returnedFromGoogle && !googleReturnShown) {
      googleReturnShown = true;
      router.navigate('/you');
    }
  }, [ready, session]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const pushed = {
    headerShown: true,
    headerStyle: { backgroundColor: C.bg },
    headerTintColor: C.volt,
    headerTitleStyle: { color: C.text },
    headerShadowVisible: false,
    headerBackTitle: 'Back',
    contentStyle: { backgroundColor: C.bg },
  } as const;

  return (
    <Stack key={LIVE_THEME ? undefined : themeV} screenOptions={{ contentStyle: { backgroundColor: C.bg } }}>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="workout/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="summary/[id]" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
        <Stack.Screen name="pick-exercises" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="exercise/[id]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="exercise/edit" options={{ ...pushed, title: 'Exercise', presentation: 'modal' }} />
        <Stack.Screen name="routine/[id]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="routine/edit" options={{ ...pushed, title: 'Routine', presentation: 'modal' }} />
        <Stack.Screen name="plan/[id]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="history/[id]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="gym/[id]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="gym/edit" options={{ ...pushed, title: 'Gym', presentation: 'modal' }} />
        <Stack.Screen name="gym/add" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="import" options={{ ...pushed, title: 'Import history' }} />
        <Stack.Screen name="password" options={{ ...pushed, title: 'Password' }} />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}
