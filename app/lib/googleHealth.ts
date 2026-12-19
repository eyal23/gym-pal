// Google Health export: finished workouts go to the user's Google Health account as strength
// training sessions. All the Google work happens in the google-health Edge Function; the app only
// starts the Google sign-in, shows the status and asks the server to send what's new.

import { useSyncExternalStore } from 'react';
import { Linking, Platform } from 'react-native';

import { isDemo } from './demo';
import { supabase } from './supabase';

export type GoogleHealthStatus = {
  configured: boolean;
  connected: boolean;
  connected_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  needs_reconnect: boolean;
  sent_count: number;
};

type State = { status: GoogleHealthStatus | null; busy: 'connect' | 'sync' | 'disconnect' | null; message: string | null; error: string | null };
let state: State = { status: null, busy: null, message: null, error: null };
const listeners = new Set<() => void>();
function set(p: Partial<State>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function useGoogleHealth() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state
  );
}

const CONNECTED_KEY = 'gympal.googleHealth.connected';
const storage = typeof localStorage === 'undefined' ? null : localStorage;
const rememberConnected = (on: boolean) => storage?.setItem(CONNECTED_KEY, on ? '1' : '0');
const knownConnected = () => storage?.getItem(CONNECTED_KEY) === '1';

const REASONS: Record<string, string> = {
  denied: 'You cancelled the Google sign-in.',
  scope: "Google didn't give permission to add workouts. Connect again and keep the permission ticked.",
  not_linked: 'This Google account has no Google Health profile yet. Open the Google Health app once, then connect again.',
  expired: 'The sign-in took too long. Try again.',
  bad_state: 'The sign-in took too long. Try again.',
  not_configured: "Google Health isn't set up on the server yet.",
};

// Coming back from Google: the server sends the browser to the app with ?google_health=...
// Read it once, before anything else touches the address, then tidy the address.
export const returnedFromGoogle: boolean = (() => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  const result = q.get('google_health');
  if (!result) return false;
  if (result === 'connected') {
    rememberConnected(true);
    state = { ...state, message: 'Google Health connected. Finished workouts will be sent from now on.' };
  } else {
    state = { ...state, error: REASONS[q.get('reason') ?? ''] ?? "Google sign-in didn't finish. Try again." };
  }
  q.delete('google_health');
  q.delete('reason');
  const rest = q.toString();
  window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
  return true;
})();

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('google-health', { body });
  if (error) {
    // FunctionsHttpError carries the server's response; show its message when there is one.
    const res = (error as { context?: Response }).context;
    let msg = error.message;
    try {
      const j = res ? await res.json() : null;
      if (j?.error) msg = j.error;
    } catch {
      /* keep the generic message */
    }
    throw new Error(msg);
  }
  return data as T;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function refreshGoogleHealth() {
  if (isDemo) return;
  try {
    const status = await call<GoogleHealthStatus>({ action: 'status' });
    rememberConnected(status.connected);
    set({ status });
  } catch (e) {
    set({ error: errText(e) });
  }
}

export async function connectGoogleHealth() {
  set({ busy: 'connect', error: null, message: null });
  try {
    const { url } = await call<{ url: string }>({ action: 'start' });
    if (Platform.OS === 'web') window.location.assign(url);
    else await Linking.openURL(url);
  } catch (e) {
    set({ error: errText(e) });
  } finally {
    set({ busy: null });
  }
}

export async function disconnectGoogleHealth() {
  set({ busy: 'disconnect', error: null, message: null });
  try {
    await call({ action: 'disconnect' });
    rememberConnected(false);
    set({ message: 'Google Health disconnected. Workouts already sent stay there.' });
    await refreshGoogleHealth();
  } catch (e) {
    set({ error: errText(e) });
  } finally {
    set({ busy: null });
  }
}

type SyncResult = { sent: number; updated: number; removed: number; failed: number; errors?: string[]; needs_reconnect?: boolean };

let inFlight: Promise<void> | null = null;

// Send new, changed and deleted workouts. `manual` shows the outcome; `resend` sends everything
// in the last 30 days again (for when something looks wrong in Google Health).
export function sendToGoogleHealth(opts: { manual?: boolean; resend?: boolean } = {}): Promise<void> {
  if (isDemo) return Promise.resolve();
  if (inFlight) return inFlight;
  inFlight = (async () => {
    if (opts.manual) set({ busy: 'sync', error: null, message: null });
    try {
      const r = await call<SyncResult>({ action: 'sync', time_zone: timeZone(), resend: Boolean(opts.resend) });
      if (opts.manual) {
        const parts = [r.sent && `${r.sent} sent`, r.updated && `${r.updated} updated`, r.removed && `${r.removed} removed`].filter(Boolean);
        set(r.errors?.length ? { error: r.errors[0] } : { message: parts.length ? `Google Health: ${parts.join(', ')}.` : 'Google Health is up to date.' });
      }
    } catch (e) {
      if (opts.manual) set({ error: errText(e) });
      else console.warn('google health sync failed', errText(e));
    } finally {
      inFlight = null;
      if (opts.manual) set({ busy: null });
      await refreshGoogleHealth();
    }
  })();
  return inFlight;
}

let sentThisSession = false;
// Called after each successful sync with Supabase: once the workouts are on the server, send them on.
export function afterServerSync(pushed: number) {
  if (isDemo || !knownConnected()) return;
  if (pushed === 0 && sentThisSession) return;
  sentThisSession = true;
  sendToGoogleHealth();
}

export const clearGoogleHealthNotice = () => set({ message: null, error: null });
