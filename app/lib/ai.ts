// The app side of "Generate workout" and the user's own free Gemini key.
// All AI calls go through the generate-workout Edge Function; the key never comes back to the phone.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

import { getDb } from './db';
import { isDemo } from './demo';
import { syncNow } from './sync';
import { supabase } from './supabase';

export const KEYS_URL = 'https://aistudio.google.com/apikey';

export class AiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

const NETWORK_ERROR = "Couldn't reach the server. Check your connection.";

async function call<T>(body: object): Promise<T> {
  if (isDemo) {
    const b = body as { action: string; key?: string };
    if (b.action === 'save_key') return { last4: b.key!.slice(-4) } as T;
    if (b.action === 'delete_key') return { ok: true } as T;
    throw new AiError('Generating needs the server, so it is off in demo mode.');
  }
  const { data, error } = await supabase.functions.invoke('generate-workout', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const j = await error.context.json().catch(() => null);
      throw new AiError(j?.error ?? 'Something went wrong. Try again.', j?.code);
    }
    throw new AiError(NETWORK_ERROR);
  }
  return data as T;
}

export const saveAiKey = (key: string) => call<{ last4: string }>({ action: 'save_key', key });
export const deleteAiKey = () => call<{ ok: true }>({ action: 'delete_key' });
type Generated = { planned_session_id: string; name: string };

// Gemini can take up to ~2 minutes, but iPhone Safari gives up on a request after about a minute
// even though the server keeps going and saves the plan. So when the connection drops, keep
// syncing for a while and pick up the plan once it lands.
const WAIT_FOR_PLAN_MS = 160_000;

export async function generateWorkout(note: string, date: string): Promise<Generated> {
  const started = Date.now();
  try {
    return await call<Generated>({ action: 'generate', note, date });
  } catch (e) {
    if (!(e instanceof AiError) || e.code || e.message !== NETWORK_ERROR) throw e;
    const since = new Date(started - 10_000).toISOString();
    while (Date.now() - started < WAIT_FOR_PLAN_MS) {
      await new Promise((r) => setTimeout(r, 5000));
      await syncNow().catch(() => {});
      const row = await getDb()
        .getFirstAsync<{ id: string; name: string }>(
          `SELECT id, name FROM planned_sessions
           WHERE created_by = 'gemini' AND planned_date = ? AND created_at >= ? AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
          date,
          since
        )
        .catch(() => null);
      if (row) return { planned_session_id: row.id, name: row.name };
    }
    throw e;
  }
}

// Key status: 'loading' | null (no key) | last 4 characters. Unknown offline.
let cached: string | null | undefined;
const listeners = new Set<() => void>();
export function setKeyStatus(v: string | null) {
  cached = v;
  listeners.forEach((l) => l());
}

export function useAiKey() {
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
