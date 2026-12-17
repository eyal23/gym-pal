export const MUSCLE_LABEL: Record<string, string> = {
  chest: 'Chest',
  upper_back: 'Upper back',
  lats: 'Lats',
  lower_back: 'Lower back',
  traps: 'Traps',
  front_delts: 'Front delts',
  side_delts: 'Side delts',
  rear_delts: 'Rear delts',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  abs: 'Abs',
  obliques: 'Obliques',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  adductors: 'Adductors',
  abductors: 'Abductors',
  calves: 'Calves',
  neck: 'Neck',
  full_body: 'Full body',
  cardio: 'Cardio',
};

export const MUSCLES = Object.keys(MUSCLE_LABEL);

export const MUSCLE_GROUPS: { key: string; label: string; muscles: string[] }[] = [
  { key: 'chest', label: 'Chest', muscles: ['chest'] },
  { key: 'back', label: 'Back', muscles: ['upper_back', 'lats', 'lower_back', 'traps'] },
  { key: 'shoulders', label: 'Shoulders', muscles: ['front_delts', 'side_delts', 'rear_delts'] },
  { key: 'arms', label: 'Arms', muscles: ['biceps', 'triceps', 'forearms'] },
  { key: 'legs', label: 'Legs', muscles: ['quads', 'hamstrings', 'glutes', 'adductors', 'abductors', 'calves'] },
  { key: 'core', label: 'Core', muscles: ['abs', 'obliques'] },
  { key: 'other', label: 'Other', muscles: ['neck', 'full_body', 'cardio'] },
];

export function groupOf(muscle: string) {
  return MUSCLE_GROUPS.find((g) => g.muscles.includes(muscle))?.key ?? 'other';
}

export const EQUIPMENT_LABEL: Record<string, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbell',
  machine: 'Machine',
  cable: 'Cable',
  bodyweight: 'Bodyweight',
  kettlebell: 'Kettlebell',
  band: 'Band',
  other: 'Other',
};

export const TRACKING_LABEL: Record<string, string> = {
  weight_reps: 'Weight × reps',
  reps: 'Reps only',
  time: 'Time',
  distance: 'Distance',
  weight_time: 'Weight × time',
  distance_time: 'Distance + time',
};
