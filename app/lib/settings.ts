import { useSyncExternalStore } from 'react';

import { getMeta, setMeta } from './db';

// Phone-only preferences, kept in the local meta table.
export type Settings = { defaultRestSeconds: number };
let settings: Settings = { defaultRestSeconds: 120 };
const listeners = new Set<() => void>();

export async function loadSettings() {
  const raw = await getMeta('settings');
  if (raw) settings = { ...settings, ...JSON.parse(raw) };
  listeners.forEach((l) => l());
}

export function getSettings() {
  return settings;
}

export async function updateSettings(p: Partial<Settings>) {
  settings = { ...settings, ...p };
  await setMeta('settings', JSON.stringify(settings));
  listeners.forEach((l) => l());
}

export function useSettings() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => settings,
    () => settings
  );
}
