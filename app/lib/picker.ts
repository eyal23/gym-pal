import { router } from 'expo-router';

// Opens the exercise picker and resolves with the chosen exercise ids ([] if cancelled).
export type PickResult = { ids: string[]; superset: boolean };
let pending: ((r: PickResult) => void) | null = null;
export let pickerOptions: { multi: boolean; title: string } = { multi: true, title: 'Add exercises' };

export function pickExercises(opts: Partial<typeof pickerOptions> = {}): Promise<PickResult> {
  pending?.({ ids: [], superset: false });
  pickerOptions = { multi: true, title: 'Add exercises', ...opts };
  return new Promise((resolve) => {
    pending = resolve;
    router.push('/pick-exercises');
  });
}

export function resolvePick(r: PickResult) {
  const p = pending;
  pending = null;
  p?.(r);
}
