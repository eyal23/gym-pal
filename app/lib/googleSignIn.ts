// Sign in with Google, through Supabase Auth's Google provider. Web app only for now: the browser
// goes to Google and comes back to the app with the session in the address (implicit flow), which
// the Supabase client picks up on load (detectSessionInUrl).
//
// The button shows only when the Google provider is turned on in Supabase, so the app works the
// same as before until it is set up (see docs/google-sign-in.md).

import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { resetRedirect, supabase } from './supabase';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';

const ENABLED_KEY = 'gympal.googleSignIn.enabled';
const storage = typeof localStorage === 'undefined' ? null : localStorage;
let enabled: boolean | null = null;

// Is the Google provider on? Asks Supabase Auth's public settings once per launch and remembers the
// last answer, so the button doesn't pop in after the screen has drawn.
export function useGoogleSignInEnabled(): boolean {
  const [on, setOn] = useState<boolean>(() => isWeb && (enabled ?? storage?.getItem(ENABLED_KEY) === '1'));
  useEffect(() => {
    if (!isWeb || !url || !key || enabled !== null) return;
    let alive = true;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { external?: { google?: boolean } } | null) => {
        if (!s) return;
        enabled = s.external?.google === true;
        storage?.setItem(ENABLED_KEY, enabled ? '1' : '0');
        if (alive) setOn(enabled);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return on;
}

// Where Google should send people back to: the page they started on when that's the Claude
// connector's consent page (so they can finish allowing it), otherwise the app's start page.
function returnAddress(): string | undefined {
  if (!isWeb) return resetRedirect;
  if (/\/oauth\/consent\/?$/.test(window.location.pathname)) {
    const here = new URL(window.location.href);
    here.hash = '';
    return here.toString();
  }
  return resetRedirect;
}

// Leaves the app for Google's account picker. Resolves with an error message if it couldn't start.
export async function signInWithGoogle(): Promise<string | null> {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: returnAddress(),
      skipBrowserRedirect: true,
      // Always show the account picker, so someone with several Google accounts picks the right one.
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error || !data?.url) return error?.message ?? "Couldn't start Google sign-in.";
  window.location.assign(data.url);
  return null;
}
