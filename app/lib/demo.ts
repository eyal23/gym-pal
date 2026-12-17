// Demo mode (EXPO_PUBLIC_DEMO=1): no sign-in, no network. The local database is filled once from
// public/demo-data.json (a dump made by scripts/make-demo-data.sh; gitignored because it is real history).
import { getDb, notifyChange, setMeta } from './db';
import { TABLE_ORDER, TABLES } from './db/schema';

export const isDemo = process.env.EXPO_PUBLIC_DEMO === '1';

export async function loadDemoData(): Promise<string> {
  const db = getDb();
  const existing = await db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = 'demoUser'");
  if (existing) return existing.value;
  const res = await fetch('/demo-data.json');
  const dump = (await res.json()) as { userId: string; tables: Record<string, Record<string, unknown>[]> };
  await db.withTransactionAsync(async () => {
    for (const t of TABLE_ORDER) {
      const cols = Object.keys(TABLES[t]);
      for (const r of dump.tables[t] ?? []) {
        await db.runAsync(
          `INSERT OR REPLACE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          ...cols.map((c) => {
            const v = r[c];
            if (v == null) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            if (Array.isArray(v)) return JSON.stringify(v);
            return v as string | number;
          })
        );
      }
    }
  });
  await setMeta('demoUser', dump.userId);
  notifyChange(false);
  return dump.userId;
}
