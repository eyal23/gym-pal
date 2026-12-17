export function kg(n: number | null | undefined, unit = true): string {
  if (n == null) return '–';
  const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return unit ? `${s} kg` : s;
}

export function num(n: number | null | undefined): string {
  if (n == null) return '';
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export function bigKg(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}t`;
  return `${Math.round(n).toLocaleString('en-US')} kg`;
}

export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function duration(startIso: string, endIso: string | null): string {
  if (!endIso) return '';
  const min = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000);
  if (min < 2) return '';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

// Local calendar date as YYYY-MM-DD.
export function localDate(d: Date | string = new Date()): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - dow);
  return x;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function dayLabel(d: Date | string): string {
  const x = typeof d === 'string' ? (d.length === 10 ? parseLocalDate(d) : new Date(d)) : d;
  const today = parseLocalDate(localDate());
  const diff = Math.round((parseLocalDate(localDate(x)).getTime() - today.getTime()) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  const base = `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]}`;
  return x.getFullYear() === today.getFullYear() ? base : `${base} ${x.getFullYear()}`;
}

export function shortDate(d: Date | string): string {
  const x = typeof d === 'string' ? (d.length === 10 ? parseLocalDate(d) : new Date(d)) : d;
  return `${x.getDate()} ${MONTHS[x.getMonth()]}${x.getFullYear() !== new Date().getFullYear() ? ` ${String(x.getFullYear()).slice(2)}` : ''}`;
}

export function monthLabel(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${MONTHS_LONG[x.getMonth()]} ${x.getFullYear()}`;
}

export function timeOfDay(iso: string): string {
  const x = new Date(iso);
  return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const days = Math.round((parseLocalDate(localDate()).getTime() - parseLocalDate(localDate(iso)).getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  return `${(days / 365).toFixed(1)} years ago`;
}

export function repRange(min: number | null, max: number | null): string | null {
  if (min == null && max == null) return null;
  if (min != null && max != null) return min === max ? `${min}` : `${min}–${max}`;
  return `${min ?? max}`;
}

export function parseNum(s: string): number | null {
  const t = s.replace(',', '.').trim();
  if (t === '' || t === '-' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
