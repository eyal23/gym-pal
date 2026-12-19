// Theme swatches for the You tab. Each one is a tiny preview of the real palette.
import { router } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { applyTheme, C, LIVE_THEME, R, S, sheet, T, THEMES, type ThemeId, useThemeId } from '@/lib/theme';

export function ThemePicker() {
  const current = useThemeId();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S.md, paddingRight: S.lg }}>
      {(Object.keys(THEMES) as ThemeId[]).map((id) => {
        const t = THEMES[id];
        const p = t.colors;
        const active = id === current;
        return (
          <Pressable
            key={id}
            onPress={() => {
              applyTheme(id);
              // Native remounts the screens with the new colours; come back to where the picker is.
              if (!LIVE_THEME) setTimeout(() => router.navigate('/you'), 0);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${t.name} theme`}
            style={[styles.swatch, { backgroundColor: p.bg, borderColor: active ? C.volt : C.border }, active && { borderWidth: 2 }]}>
            <View style={[styles.mini, { backgroundColor: p.surface, borderColor: p.border }]}>
              <View style={[styles.line, { backgroundColor: p.text, width: '70%' }]} />
              <View style={[styles.line, { backgroundColor: p.textFaint, width: '45%' }]} />
              <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }}>
                <View style={[styles.dot, { backgroundColor: p.volt }]} />
                <View style={[styles.dot, { backgroundColor: p.claude }]} />
                <View style={[styles.dot, { backgroundColor: p.warmup }]} />
              </View>
              <View style={[styles.btn, { backgroundColor: p.volt }]}>
                <Icon name="check" size={10} color={p.voltInk} />
              </View>
            </View>
            <Text style={[styles.name, { color: p.text }]}>{t.name}</Text>
            {active ? <Text style={[T.small, { color: p.volt, fontWeight: '700' }]}>In use</Text> : <Text style={[T.small, { color: p.textDim }]}>{t.dark ? 'Dark' : 'Light'}</Text>}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The current theme's one-line description; follows theme changes. */
export function ThemeBlurb() {
  const id = useThemeId();
  return <Text style={[T.small, { color: C.textFaint, marginTop: -S.sm }]}>{THEMES[id].blurb} Saved on this phone.</Text>;
}

const styles = sheet(() => ({
  swatch: { width: 112, borderRadius: R.lg, borderWidth: 1, padding: S.sm, gap: 4 },
  mini: { borderRadius: R.sm, borderWidth: 1, padding: 8, gap: 5, height: 78 },
  line: { height: 5, borderRadius: 3 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  btn: { position: 'absolute', right: 6, bottom: 6, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14, fontWeight: '700', marginTop: 4 },
}));
