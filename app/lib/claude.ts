// The app side of "Generate workout" and the user's own Claude key.
// All Claude calls go through the generate-workout Edge Function; the key never comes back to the phone.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

import { isDemo } from './demo';
import { supabase } from './supabase';

export const KEYS_URL = 'https://platform.claude.com/settings/keys';
export const BILLING_URL = 'https://platform.claude.com/settings/billing';

export class ClaudeError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

async function call<T>(body: object): Promise<T> {
  if (isDemo) {
    const b = body as { action: string; key?: string };
    if (b.action === 'save_key') return { last4: b.key!.slice(-4) } as T;
    if (b.action === 'delete_key') return { ok: true } as T;
    throw new ClaudeError('Generating needs the server, so it is off in demo mode.');
  }
  const { data, error } = await supabase.functions.invoke('generate-workout', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const j = await error.context.json().catch(() => null);
      throw new ClaudeError(j?.error ?? 'Something went wrong. Try again.', j?.code);
    }
    throw new ClaudeError("Couldn't reach the server. Check your connection.");
  }
  return data as T;
}

export const saveClaudeKey = (key: string) => call<{ last4: string }>({ action: 'save_key', key });
export const deleteClaudeKey = () => call<{ ok: true }>({ action: 'delete_key' });
export const generateWorkout = (note: string, date: string) =>
  call<{ planned_session_id: string; name: string }>({ action: 'generate', note, date });

// Key status: 'loading' | null (no key) | last 4 characters. Unknown offline.
let cached: string | null | undefined;
const listeners = new Set<() => void>();
export function setKeyStatus(v: string | null) {
  cached = v;
  listeners.forEach((l) => l());
}

export function useClaudeKey() {
  const [last4, setLast4] = useState<string | null | undefined>(cached);
  const [offline, setOffline] = useState(false);
  const refresh = useCallback(async () => {
    if (isDemo) return setKeyStatus(cached ?? null);
    const { data, error } = await supabase.from('ai_settings').select('key_last4').maybeSingle();
    if (error) return setOffline(true);
    setOffline(false);
    setKeyStatus(data?.key_last4 ?? null);
  }, []);
  useEffect(() => {
    const l = () => setLast4(cached);
    listeners.add(l);
    if (cached === undefined) refresh();
    return () => void listeners.delete(l);
  }, [refresh]);
  return { last4, loading: last4 === undefined && !offline, offline, refresh };
}
