// Gym Pal's look. Every theme keeps the same idea: one loud accent ("volt") marks progress and
// completion, violet marks anything Claude made, and set types keep their own colours.
//
// The chosen theme is read synchronously at startup (localStorage, backed by SQLite on native),
// so module-level styles are built with the right colours.
//
// On the web (the app ships as a home-screen web app) every colour in C is a CSS variable, so
// switching theme only rewrites those variables: the browser repaints in one frame and nothing
// re-renders or remounts. On native, applyTheme() updates C in place, rebuilds every sheet() and
// the root layout remounts the screens.
import 'expo-sqlite/localStorage/install';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';

type Palette = {
  bg: string; surface: string; surface2: string; surface3: string; border: string;
  text: string; textDim: string; textFaint: string;
  volt: string; voltInk: string; voltSoft: string; voltMid: string;
  claude: string; claudeInk: string; claudeSoft: string; claudeLine: string;
  warmup: string; warmupSoft: string; drop: string; failure: string;
  danger: string; dangerSoft: string; warn: string;
  gold: string; goldInk: string; goldSoft: string;
  chip: string; backdrop: string;
};

const darkSemantics = {
  claude: '#B69CFF', claudeInk: '#160F2E', claudeSoft: 'rgba(182,156,255,0.14)', claudeLine: 'rgba(182,156,255,0.35)',
  warmup: '#FFB547', warmupSoft: 'rgba(255,181,71,0.1)', drop: '#6CB8FF', failure: '#FF6B6B',
  danger: '#FF6B6B', dangerSoft: 'rgba(255,107,107,0.14)', warn: '#FFB547',
  gold: '#FFD25E', goldInk: '#2B1E00', goldSoft: 'rgba(255,210,94,0.14)',
  chip: 'rgba(255,255,255,0.06)', backdrop: 'rgba(0,0,0,0.6)',
};

const accent = (hex: string, ink: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return { volt: hex, voltInk: ink, voltSoft: `rgba(${r},${g},${b},0.13)`, voltMid: `rgba(${r},${g},${b},0.45)` };
};

export type ThemeId = 'volt' | 'ember' | 'glacier' | 'blossom' | 'daylight';

export const THEMES: Record<ThemeId, { name: string; blurb: string; dark: boolean; colors: Palette; supersets: string[] }> = {
  volt: {
    name: 'Volt',
    blurb: 'Chalk and iron with an electric lime. The original.',
    dark: true,
    colors: {
      bg: '#0B0C0F', surface: '#15171C', surface2: '#1D2027', surface3: '#262A33', border: '#2A2E37',
      text: '#F3F4F6', textDim: '#A0A6B1', textFaint: '#626A77',
      ...accent('#C8F560', '#101400'), ...darkSemantics,
    },
    supersets: ['#6CB8FF', '#FF8FD1', '#FFB547', '#5EE3C1', '#B69CFF'],
  },
  ember: {
    name: 'Ember',
    blurb: 'Warm charcoal and a forge orange.',
    dark: true,
    colors: {
      bg: '#100C0A', surface: '#1A1512', surface2: '#231C18', surface3: '#2E2520', border: '#352B25',
      text: '#F7F2EE', textDim: '#B3A79E', textFaint: '#71665E',
      ...accent('#FF8A3D', '#1E0C00'), ...darkSemantics, warmup: '#FFD25E', warmupSoft: 'rgba(255,210,94,0.1)', warn: '#FFD25E',
    },
    supersets: ['#6CB8FF', '#FF8FD1', '#FFD25E', '#5EE3C1', '#B69CFF'],
  },
  glacier: {
    name: 'Glacier',
    blurb: 'Deep navy with an icy cyan.',
    dark: true,
    colors: {
      bg: '#0A0E14', surface: '#121822', surface2: '#19212D', surface3: '#222C3A', border: '#263242',
      text: '#EEF4FA', textDim: '#9DAAB9', textFaint: '#5D6B7C',
      ...accent('#5CE1E6', '#00191A'), ...darkSemantics, drop: '#8FA8FF',
    },
    supersets: ['#8FA8FF', '#FF8FD1', '#FFB547', '#C8F560', '#B69CFF'],
  },
  blossom: {
    name: 'Blossom',
    blurb: 'Dark plum with a hot pink.',
    dark: true,
    colors: {
      bg: '#0F0B0F', surface: '#1A141A', surface2: '#231B23', surface3: '#2E242E', border: '#382B38',
      text: '#F8F0F5', textDim: '#B5A3AF', textFaint: '#715F6B',
      ...accent('#FF7EB6', '#2A0016'), ...darkSemantics, claude: '#9FB4FF', claudeSoft: 'rgba(159,180,255,0.14)', claudeLine: 'rgba(159,180,255,0.35)', claudeInk: '#0C1230',
    },
    supersets: ['#6CB8FF', '#C8F560', '#FFB547', '#5EE3C1', '#9FB4FF'],
  },
  daylight: {
    name: 'Daylight',
    blurb: 'Light paper and forest green, for bright gyms.',
    dark: false,
    colors: {
      bg: '#F4F3EF', surface: '#FFFFFF', surface2: '#EEEDE8', surface3: '#E2E0D9', border: '#DEDCD5',
      text: '#14161A', textDim: '#565C66', textFaint: '#8A8F98',
      ...accent('#1F8A45', '#FFFFFF'),
      claude: '#6A4DDB', claudeInk: '#FFFFFF', claudeSoft: 'rgba(106,77,219,0.1)', claudeLine: 'rgba(106,77,219,0.35)',
      warmup: '#C27400', warmupSoft: 'rgba(194,116,0,0.1)', drop: '#1F6FD1', failure: '#D23A3A',
      danger: '#D23A3A', dangerSoft: 'rgba(210,58,58,0.1)', warn: '#C27400',
      gold: '#B07D00', goldInk: '#FFFFFF', goldSoft: 'rgba(176,125,0,0.12)',
      chip: 'rgba(0,0,0,0.05)', backdrop: 'rgba(20,22,26,0.45)',
    },
    supersets: ['#1F6FD1', '#C2408C', '#C27400', '#0E9C7B', '#6A4DDB'],
  },
};

const STORE_KEY = 'gympal.theme';
function stored(): ThemeId {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_KEY);
    return v && v in THEMES ? (v as ThemeId) : 'volt';
  } catch {
    return 'volt';
  }
}

let currentId: ThemeId = stored();

/** True when colours are CSS variables and a theme switch needs no re-render. */
export const LIVE_THEME = Platform.OS === 'web' && typeof document !== 'undefined';
const cssVar = (name: string) => `--gp-${name}`;

export const C: Palette = LIVE_THEME
  ? (Object.fromEntries(Object.keys(THEMES.volt.colors).map((k) => [k, `var(${cssVar(k)})`])) as Palette)
  : { ...THEMES[currentId].colors };
// Colours for superset rails, picked by group number.
export const SUPERSET_COLORS: string[] = LIVE_THEME
  ? THEMES.volt.supersets.map((_, i) => `var(${cssVar(`superset${i}`)})`)
  : [...THEMES[currentId].supersets];

// Web: set the colour variables, and paint the page itself (behind the app, under the iPhone
// status bar and home bar) and the browser's theme colour to match, so no strips show.
function paintPage() {
  if (!LIVE_THEME) return;
  const t = THEMES[currentId];
  const root = document.documentElement;
  for (const [k, v] of Object.entries(t.colors)) root.style.setProperty(cssVar(k), v);
  t.supersets.forEach((v, i) => root.style.setProperty(cssVar(`superset${i}`), v));
  root.style.colorScheme = t.dark ? 'dark' : 'light';
  root.style.backgroundColor = t.colors.bg;
  if (document.body) document.body.style.backgroundColor = t.colors.bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.colors.bg);
}
paintPage();

export const R = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 };
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

// Text styles read C when used, so they follow the theme.
export const T = {
  get hero() { return { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.8, color: C.text }; },
  get title() { return { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.4, color: C.text }; },
  get heading() { return { fontSize: 17, fontWeight: '700' as const, color: C.text }; },
  get body() { return { fontSize: 15, color: C.text }; },
  get dim() { return { fontSize: 14, color: C.textDim }; },
  get small() { return { fontSize: 12, color: C.textDim }; },
  get label() { return { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.1, color: C.textFaint, textTransform: 'uppercase' as const }; },
  num: { fontVariant: ['tabular-nums' as const] },
};

// ---------------------------------------------------------------------------
let version = 0;
const listeners = new Set<() => void>();

export function themeId() {
  return currentId;
}
export function isDarkTheme() {
  return THEMES[currentId].dark;
}
export function themeVersion() {
  return version;
}
export function onThemeChange(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Re-renders the caller when the theme changes; returns the current theme id. */
export function useThemeId() {
  const [id, setId] = useState(currentId);
  useEffect(() => onThemeChange(() => setId(currentId)), []);
  return id;
}

export function applyTheme(id: ThemeId) {
  if (!(id in THEMES) || id === currentId) return;
  currentId = id;
  if (!LIVE_THEME) {
    Object.assign(C, THEMES[id].colors);
    SUPERSET_COLORS.splice(0, SUPERSET_COLORS.length, ...THEMES[id].supersets);
  }
  try {
    localStorage.setItem(STORE_KEY, id);
  } catch {}
  version++;
  paintPage();
  listeners.forEach((l) => l());
}

// StyleSheet.create that rebuilds itself when the theme changes. Use instead of StyleSheet.create
// for any sheet that reads C.
type Styles = Parameters<typeof StyleSheet.create>[0];
export function sheet<S extends Styles>(make: () => S & Styles): Readonly<S> {
  let built: Readonly<S> | null = null;
  let builtFor = -1;
  return new Proxy({} as Readonly<S>, {
    get(_, key) {
      if (!built || (!LIVE_THEME && builtFor !== version)) {
        built = StyleSheet.create(make());
        builtFor = version;
      }
      return built[key as keyof S];
    },
  });
}
