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

// Back from a Google sign-in that didn't finish (cancelled, or refused by Supabase), the address
// carries error=...&error_description=... in the query or the hash. Read it before the client sees
// it, tidy the address, and let the sign-in screen show it.
export const authErrorFromUrl: string | null = (() => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const code = q.get('error') ?? h.get('error');
  if (!code) return null;
  const description = q.get('error_description') ?? h.get('error_description');
  for (const p of [q, h]) for (const k of ['error', 'error_code', 'error_description']) p.delete(k);
  const query = q.toString();
  const hash = h.toString();
  window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + (hash ? `#${hash}` : ''));
  if (description && /sign.?ups?.*not allowed/i.test(description)) return 'Sign-ups are closed right now.';
  if (description) return `Google sign-in didn't finish: ${description}`;
  return code === 'access_denied' ? 'Google sign-in was cancelled.' : "Google sign-in didn't finish. Try again.";
})();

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
