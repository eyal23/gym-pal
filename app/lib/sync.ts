// Two-way sync between the phone's SQLite copy and Supabase.
//
// Push: every row with _dirty = 1 is upserted (parents first). The flag is cleared only if the row
// wasn't edited again while the request was in flight (updated_at unchanged).
// Pull: per table, everything with updated_at newer than the last pull (minus a small overlap).
// A pulled row never overwrites a local row that still has unpushed changes, so the phone's edit
// wins and reaches the server on the next push (last write wins).

import { useSyncExternalStore } from 'react';

import { getDb, getMeta, isDbOpen, notifyChange, setMeta } from './db';
import { fromServer, OPTIONAL_SERVER_COLUMNS, TABLE_ORDER, TABLES, toServer, type TableName } from './db/schema';
import { isDemo } from './demo';
import { afterServerSync } from './googleHealth';
import { supabase } from './supabase';

type SyncState = { status: 'idle' | 'syncing' | 'error' | 'offline'; lastSyncedAt: string | null; error: string | null; firstSyncDone: boolean };
let state: SyncState = { status: 'idle', lastSyncedAt: null, error: null, firstSyncDone: false };
const listeners = new Set<() => void>();
function set(p: Partial<SyncState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export const getSyncState = () => state;

export function useSyncState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state
  );
}

const PAGE = 1000;
const OVERLAP_MS = 5000;
// Columns the server turned out not to have (an optional migration not applied yet).
const missingColumns = new Set<string>();

async function push(): Promise<number> {
  const db = getDb();
  let pushed = 0;
  for (const table of TABLE_ORDER) {
    // Built-in exercises (user_id null) are read-only on the server.
    const extra = table === 'exercises' ? ' AND user_id IS NOT NULL' : '';
    const rows = await db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table} WHERE _dirty = 1${extra} LIMIT 500`);
    if (!rows.length) continue;
    const payload = rows.map((r) => {
      const out = toServer(table, r);
      for (const c of OPTIONAL_SERVER_COLUMNS[table] ?? []) if (missingColumns.has(`${table}.${c}`)) delete out[c];
      return out;
    });
    let { error } = await supabase.from(table).upsert(payload, { onConflict: 'id' });
    if (error && error.code === 'PGRST204') {
      // "Could not find the 'x' column": the server is behind; drop optional columns and retry.
      for (const c of OPTIONAL_SERVER_COLUMNS[table] ?? []) missingColumns.add(`${table}.${c}`);
      for (const p of payload) for (const c of OPTIONAL_SERVER_COLUMNS[table] ?? []) delete p[c];
      ({ error } = await supabase.from(table).upsert(payload, { onConflict: 'id' }));
    }
    if (error) throw new Error(`push ${table}: ${error.message}`);
    for (const r of rows) {
      await db.runAsync(`UPDATE ${table} SET _dirty = 0 WHERE id = ? AND updated_at = ?`, r.id as string, r.updated_at as string);
    }
    pushed += rows.length;
    if (rows.length === 500) return pushed + (await push());
  }
  return pushed;
}

async function pullTable(table: TableName): Promise<number> {
  const db = getDb();
  const cursorKey = `pulled:${table}`;
  const cursor = await getMeta(cursorKey);
  // Look back a few seconds only when the cursor is recent (a write could still be landing);
  // an older cursor is final. Without this, rows saved together (like an import) were pulled
  // again on every sync.
  const since = cursor
    ? Date.now() - new Date(cursor).getTime() < 5 * 60_000
      ? new Date(new Date(cursor).getTime() - OVERLAP_MS).toISOString()
      : cursor
    : null;
  const cols = Object.keys(TABLES[table]);
  let offset = 0;
  let total = 0;
  let maxSeen = cursor;
  for (;;) {
    let q = supabase.from(table).select('*').order('updated_at').order('id').range(offset, offset + PAGE - 1);
    if (since) q = q.gt('updated_at', since);
    const { data, error } = await q;
    if (error) throw new Error(`pull ${table}: ${error.message}`);
    if (!data?.length) break;
    await db.withTransactionAsync(async () => {
      for (const raw of data as Record<string, unknown>[]) {
        const row = fromServer(table, raw);
        await db.runAsync(
          `INSERT INTO ${table} (${cols.join(', ')}, _dirty) VALUES (${cols.map(() => '?').join(', ')}, 0)
           ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}
           WHERE ${table}._dirty = 0`,
          ...cols.map((c) => row[c] as string | number | null)
        );
        const u = String(raw.updated_at);
        if (!maxSeen || new Date(u) > new Date(maxSeen)) maxSeen = u;
      }
    });
    total += data.length;
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  if (maxSeen && maxSeen !== cursor) await setMeta(cursorKey, maxSeen);
  return total;
}

let running: Promise<void> | null = null;
let again = false;

export function syncNow(): Promise<void> {
  if (isDemo || !isDbOpen()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    set({ status: 'syncing', error: null });
    try {
      let pushedTotal = 0;
      do {
        again = false;
        pushedTotal += await push();
        let pulled = 0;
        for (const t of TABLE_ORDER) pulled += await pullTable(t);
        if (pulled) notifyChange(false);
      } while (again);
      const now = new Date().toISOString();
      await setMeta('lastSyncedAt', now);
      set({ status: 'idle', lastSyncedAt: now, firstSyncDone: true });
      // Finished workouts are on the server now; send any new ones on to Google Health.
      afterServerSync(pushedTotal);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const offline = /network|fetch|Failed to fetch|timed out/i.test(msg);
      set({ status: offline ? 'offline' : 'error', error: msg, firstSyncDone: true });
      console.warn('sync failed', msg);
    } finally {
      running = null;
    }
  })();
  return running;
}

let timer: ReturnType<typeof setTimeout> | null = null;
// Called after every local write: push a few seconds later, batching bursts of edits.
export function scheduleSync(delayMs = 4000) {
  if (isDemo) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    syncNow();
  }, delayMs);
}

export async function loadSyncMeta() {
  set({ lastSyncedAt: await getMeta('lastSyncedAt') });
}
