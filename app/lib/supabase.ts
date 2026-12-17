import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const isConfigured = Boolean(url && key);

// A "reset password" email link lands on the web app with #...type=recovery in the address.
// Read it before the client consumes the address, so the app can ask for a new password.
export const openedFromRecovery =
  Platform.OS === 'web' && typeof window !== 'undefined' && /type=recovery/.test(window.location.hash);

// Where the reset link should send people back to (the web app's own address).
export const resetRedirect =
  Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin + (Constants.expoConfig?.experiments?.baseUrl ?? '') + '/' : undefined;

// The publishable (anon) key is safe to ship in the app: every table is protected by RLS,
// and the anon role has no grants at all. Never put the service role key here.
export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: {
    storage: typeof localStorage === 'undefined' ? undefined : localStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === 'web', // signs in from a reset-password link
  },
});
