import { randomUUID } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { createTableSql, sqlType, TABLES, type TableName } from './schema';

let db: SQLiteDatabase | null = null;
let userId: string | null = null;

export function getDb(): SQLiteDatabase {
  if (!db) throw new Error('Database not open yet');
  return db;
}

export const isDbOpen = () => db !== null;

export function setUserId(id: string | null) {
  userId = id;
}
export function getUserId(): string {
  if (!userId) throw new Error('Not signed in');
  return userId;
}

export const uuid = () => randomUUID();
export const nowIso = () => new Date().toISOString();

// Bump when TABLES gains a table or column; createTableSql() adds missing tables and
// addMissingColumns() adds missing columns to tables that already exist.
const SCHEMA_VERSION = 3;

export async function initDb(database: SQLiteDatabase) {
  db = database;
  await database.execAsync('PRAGMA journal_mode = WAL;');
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(createTableSql());
      await addMissingColumns(database);
      await database.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }
}

async function addMissingColumns(database: SQLiteDatabase) {
  for (const [table, cols] of Object.entries(TABLES)) {
    const have = new Set((await database.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name));
    for (const [c, t] of Object.entries(cols)) {
      if (!have.has(c)) await database.execAsync(`ALTER TABLE ${table} ADD COLUMN ${c} ${sqlType[t]}`);
    }
  }
}

export async function getMeta(key: string): Promise<string | null> {
  const r = await getDb().getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return r?.value ?? null;
}
export async function setMeta(key: string, value: string | null) {
  await getDb().runAsync('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

// ---------------------------------------------------------------------------
// Change notifications: every local write bumps a version; queries re-run when it changes.
// ---------------------------------------------------------------------------
let version = 0;
const listeners = new Set<() => void>();
let afterWrite: (() => void) | null = null;

export function onLocalWrite(fn: () => void) {
  afterWrite = fn;
}

export function notifyChange(local = true) {
  version++;
  listeners.forEach((l) => l());
  if (local) afterWrite?.();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDbVersion() {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

export function useQuery<T>(fn: (db: SQLiteDatabase) => Promise<T>, deps: unknown[] = []) {
  const v = useDbVersion();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(() => {
    let alive = true;
    fnRef
      .current(getDb())
      .then((d) => alive && setData(d))
      .catch((e) => {
        console.warn('query failed', e);
        if (alive) setError(e);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => run(), [run, v]);
  return { data, error, loading: data === undefined && !error };
}

// ---------------------------------------------------------------------------
// Writes. Every write stamps updated_at and marks the row dirty for the next push.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;

function encode(table: TableName, col: string, v: unknown) {
  const t = TABLES[table][col];
  if (v === undefined) return null;
  if (t === 'bool') return v == null ? null : v ? 1 : 0;
  if (t === 'json') return v == null ? null : typeof v === 'string' ? v : JSON.stringify(v);
  return v as string | number | null;
}

export async function insertRow(table: TableName, row: Row, notify = true): Promise<string> {
  const now = nowIso();
  const full: Row = { id: uuid(), user_id: getUserId(), created_at: now, deleted_at: null, ...row, updated_at: now };
  const cols = Object.keys(TABLES[table]).filter((c) => c in full);
  await getDb().runAsync(
    `INSERT INTO ${table} (${cols.join(', ')}, _dirty) VALUES (${cols.map(() => '?').join(', ')}, 1)
     ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}, _dirty = 1`,
    ...cols.map((c) => encode(table, c, full[c]))
  );
  if (notify) notifyChange();
  return full.id as string;
}

export async function updateRow(table: TableName, id: string, patch: Row, notify = true) {
  const cols = Object.keys(patch).filter((c) => c in TABLES[table] && c !== 'id');
  if (!cols.length) return;
  await getDb().runAsync(
    `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?, _dirty = 1 WHERE id = ?`,
    ...cols.map((c) => encode(table, c, patch[c])),
    nowIso(),
    id
  );
  if (notify) notifyChange();
}

export async function softDelete(table: TableName, id: string, notify = true) {
  await updateRow(table, id, { deleted_at: nowIso() }, notify);
}

export async function softDeleteWhere(table: TableName, where: string, ...params: (string | number)[]) {
  const now = nowIso();
  await getDb().runAsync(
    `UPDATE ${table} SET deleted_at = ?, updated_at = ?, _dirty = 1 WHERE deleted_at IS NULL AND ${where}`,
    now,
    now,
    ...params
  );
}

export async function wipeLocal() {
  const d = getDb();
  for (const t of Object.keys(TABLES)) await d.runAsync(`DELETE FROM ${t}`);
  await d.runAsync('DELETE FROM meta');
  notifyChange(false);
}

export async function dirtyCount(): Promise<number> {
  let n = 0;
  for (const t of Object.keys(TABLES)) {
    const r = await getDb().getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE _dirty = 1`);
    n += r?.n ?? 0;
  }
  return n;
}
