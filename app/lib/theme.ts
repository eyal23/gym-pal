// Gym Pal's look: a dark, high-contrast "chalk and iron" palette.
// One loud colour (volt) marks progress and completion; violet marks anything Claude made.
export const C = {
  bg: '#0B0C0F',
  surface: '#15171C',
  surface2: '#1D2027',
  surface3: '#262A33',
  border: '#2A2E37',
  text: '#F3F4F6',
  textDim: '#A0A6B1',
  textFaint: '#626A77',
  volt: '#C8F560',
  voltInk: '#101400',
  voltSoft: 'rgba(200,245,96,0.12)',
  claude: '#B69CFF',
  claudeSoft: 'rgba(182,156,255,0.14)',
  warmup: '#FFB547',
  drop: '#6CB8FF',
  failure: '#FF6B6B',
  danger: '#FF6B6B',
  dangerSoft: 'rgba(255,107,107,0.14)',
  warn: '#FFB547',
  gold: '#FFD25E',
  goldSoft: 'rgba(255,210,94,0.14)',
};

// Colours for superset rails, picked by group number.
export const SUPERSET_COLORS = ['#6CB8FF', '#FF8FD1', '#FFB547', '#5EE3C1', '#B69CFF'];

export const R = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 };
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export const T = {
  hero: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.8, color: C.text },
  title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.4, color: C.text },
  heading: { fontSize: 17, fontWeight: '700' as const, color: C.text },
  body: { fontSize: 15, color: C.text },
  dim: { fontSize: 14, color: C.textDim },
  small: { fontSize: 12, color: C.textDim },
  label: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.1, color: C.textFaint, textTransform: 'uppercase' as const },
  num: { fontVariant: ['tabular-nums' as const] },
};
