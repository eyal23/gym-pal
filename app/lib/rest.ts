// The rest timer. Lives outside React so it survives screen changes; a local notification
// fires when rest is over if the phone is locked or the app is in the background.
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';

type Rest = { endsAt: number; total: number; label: string } | null;
let rest: Rest = null;
const listeners = new Set<() => void>();
let doneTimer: ReturnType<typeof setTimeout> | null = null;
let notificationId: string | null = null;

const emit = () => listeners.forEach((l) => l());

async function notifications() {
  if (Platform.OS === 'web') return null;
  try {
    return await import('expo-notifications');
  } catch {
    return null;
  }
}

export async function prepareRestNotifications() {
  const N = await notifications();
  if (!N) return;
  try {
    N.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
    });
    const p = await N.getPermissionsAsync();
    if (!p.granted && p.canAskAgain) await N.requestPermissionsAsync();
  } catch (e) {
    console.warn('notifications unavailable', e);
  }
}

async function cancelNotification() {
  const N = await notifications();
  if (N && notificationId) await N.cancelScheduledNotificationAsync(notificationId).catch(() => {});
  notificationId = null;
}

async function scheduleNotification(seconds: number, label: string) {
  await cancelNotification();
  const N = await notifications();
  if (!N || seconds < 3) return;
  try {
    notificationId = await N.scheduleNotificationAsync({
      content: { title: 'Rest is over', body: label ? `Next: ${label}` : 'Time for the next set', sound: true },
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.round(seconds) },
    });
  } catch {
    notificationId = null;
  }
}

function arm() {
  if (doneTimer) clearTimeout(doneTimer);
  if (!rest) return;
  const ms = rest.endsAt - Date.now();
  scheduleNotification(ms / 1000, rest.label);
  doneTimer = setTimeout(() => {
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    rest = null;
    emit();
  }, Math.max(0, ms));
}

export function startRest(seconds: number, label = '') {
  if (seconds <= 0) return stopRest();
  rest = { endsAt: Date.now() + seconds * 1000, total: seconds, label };
  arm();
  emit();
}

export function adjustRest(delta: number) {
  if (!rest) return;
  const endsAt = rest.endsAt + delta * 1000;
  if (endsAt <= Date.now()) return stopRest();
  rest = { ...rest, endsAt, total: Math.max(rest.total + delta, 1) };
  arm();
  emit();
}

export function stopRest() {
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = null;
  rest = null;
  cancelNotification();
  emit();
}

export function useRest(): Rest {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => rest,
    () => rest
  );
}
