// A small drawing of the exercise, like Strong's. Exercises without a drawing show a muscle-group icon.
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { EXERCISE_IMAGES } from '@/lib/exerciseImages';
import { groupOf } from '@/lib/muscles';
import { C, sheet } from '@/lib/theme';

export function exerciseImage(name: string) {
  return EXERCISE_IMAGES[name.trim().toLowerCase()];
}

function fallbackIcon(muscle: string): IconName {
  if (muscle === 'cardio') return 'run';
  if (muscle === 'full_body') return 'fullBody';
  if (groupOf(muscle) === 'core') return 'core';
  return 'dumbbell';
}

export function ExerciseThumb({
  name,
  muscle,
  size = 44,
  checked,
  style,
}: {
  name: string;
  muscle: string;
  size?: number;
  /** Shows a tick over the picture (selected in a picker). */
  checked?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const img = exerciseImage(name);
  const radius = Math.round(size * 0.24);
  return (
    <View style={[{ width: size, height: size }, style]}>
      {img ? (
        <View style={[styles.tile, { borderRadius: radius, backgroundColor: '#FFFFFF' }]}>
          <Image source={img} style={{ width: '100%', height: '100%' }} resizeMode="contain" accessibilityIgnoresInvertColors />
        </View>
      ) : (
        <View style={[styles.tile, { borderRadius: radius, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' }]}>
          <Icon name={fallbackIcon(muscle)} size={Math.round(size * 0.5)} color={C.textDim} />
        </View>
      )}
      {checked ? (
        <View style={[styles.check, { borderRadius: radius }]}>
          <View style={styles.checkDot}>
            <Icon name="check" size={14} color={C.voltInk} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = sheet(() => ({
  tile: { flex: 1, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(127,127,127,0.35)' },
  check: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  checkDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.volt },
}));
