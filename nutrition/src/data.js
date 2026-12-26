import { supabase, isDemo } from './supabase.js';
import { demoApi } from './demo.js';
import { lookupOFF } from './off.js';

// All reads and writes go through the public nutrition_* views (row level security applies).
// Rows are never hard-deleted: "remove" sets deleted_at.

export const MEALS = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'snack', label: 'Snacks' },
];

function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

const ENTRY_FIELDS = 'id,eaten_on,eaten_at,meal,name,quantity,unit,kcal,protein_g,carbs_g,fat_g,food_id,notes,source,created_by,created_at';

const liveApi = {
  async day(date) {
    const [entries, targets, weight] = await Promise.all([
      supabase.from('nutrition_entries').select(ENTRY_FIELDS).eq('eaten_on', date).is('deleted_at', null).order('created_at'),
      supabase.from('nutrition_targets').select('*').is('deleted_at', null).lte('starts_on', date).order('starts_on', { ascending: false }).limit(1),
      supabase.from('body_weights').select('measured_on,weight_kg').eq('measured_on', date).is('deleted_at', null).limit(1),
    ]);
    return { entries: check(entries), target: check(targets)[0] ?? null, weight: check(weight)[0]?.weight_kg ?? null };
  },
  async range(from, to) {
    const [days, targets] = await Promise.all([
      supabase.from('nutrition_days').select('*').gte('eaten_on', from).lte('eaten_on', to).order('eaten_on'),
      supabase.from('nutrition_targets').select('*').is('deleted_at', null).lte('starts_on', to).order('starts_on', { ascending: false }),
    ]);
    return { days: check(days), targets: check(targets) };
  },
  // Recent distinct items, newest first, to refill an entry from what was logged before.
  async recent(limit = 300) {
    const rows = check(
      await supabase.from('nutrition_entries').select('name,quantity,unit,kcal,protein_g,carbs_g,fat_g,eaten_on')
        .is('deleted_at', null).order('eaten_on', { ascending: false }).order('created_at', { ascending: false }).limit(limit),
    );
    return dedupe(rows);
  },
  async foods() {
    return check(await supabase.from('nutrition_foods').select('*').is('deleted_at', null).order('name'));
  },
  // Body weight lives in Gym Pal's body_weights table (shared with the Gym Pal app).
  async weights(from, to) {
    return check(await supabase.from('body_weights').select('measured_on,weight_kg').is('deleted_at', null)
      .gte('measured_on', from).lte('measured_on', to).order('measured_on'));
  },
  async logWeight(kg, date) {
    const out = check(await supabase.rpc('mcp_nutrition_log_weight', { p_kg: kg, p_date: date }));
    if (out?.error) throw new Error(out.error);
    return out;
  },
  async deleteWeight(date) {
    const out = check(await supabase.rpc('mcp_nutrition_delete_weight', { p_date: date }));
    if (out?.error) throw new Error(out.error);
    return out;
  },
  // A product by barcode: the person's own saved food first, else Open Food Facts.
  async lookupBarcode(code) {
    const saved = check(await supabase.from('nutrition_foods').select('*').eq('barcode', code).is('deleted_at', null).limit(1))[0];
    if (saved) {
      return { source: 'saved', food: { name: saved.name, barcode: code, quantity: saved.serving_quantity, unit: saved.serving_unit,
        kcal: saved.kcal, protein_g: saved.protein_g, carbs_g: saved.carbs_g, fat_g: saved.fat_g, food_id: saved.id } };
    }
    const off = await lookupOFF(code);
    return off ? { source: 'off', food: off } : null;
  },
  async saveFood(fields) {
    const out = check(await supabase.rpc('mcp_nutrition_save_food', { p_food: fields }));
    if (out?.error) throw new Error(out.error);
    return out.saved ?? out.updated;
  },
  addEntry: async (fields) => check(await supabase.from('nutrition_entries').insert(fields).select(ENTRY_FIELDS).single()),
  updateEntry: async (id, fields) => check(await supabase.from('nutrition_entries').update(fields).eq('id', id).select(ENTRY_FIELDS).single()),
  addTarget: async (fields) => check(await supabase.from('nutrition_targets').insert(fields).select().single()),
  updateTarget: async (id, fields) => check(await supabase.from('nutrition_targets').update(fields).eq('id', id).select().single()),
};

export function dedupe(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const k = `${r.name.trim().toLowerCase()}|${r.quantity ?? ''}|${r.unit ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export const api = isDemo ? demoApi : liveApi;
export const removeEntry = (id) => api.updateEntry(id, { deleted_at: new Date().toISOString() });
export const restoreEntry = (id) => api.updateEntry(id, { deleted_at: null });

// ---------------------------------------------------------------------------
// Dates (the phone's local day)
// ---------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = () => iso(new Date());
export const addDays = (s, n) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
// Weeks start on Sunday, as in Israel.
export const weekStart = (s) => addDays(s, -parse(s).getDay());

export function dayLabel(s) {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  if (s === addDays(t, 1)) return 'Tomorrow';
  return parse(s).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
export const shortDay = (s) => parse(s).toLocaleDateString(undefined, { weekday: 'narrow' });
export const dayNum = (s) => parse(s).getDate();
export function rangeLabel(a, b) {
  const A = parse(a);
  const B = parse(b);
  const f = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return A.getMonth() === B.getMonth() ? `${f(A)}–${B.getDate()}` : `${f(A)} – ${f(B)}`;
}

// Meal for a time of day, same rule as the connector.
export function mealForNow(date = new Date()) {
  const h = date.getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 16 && h < 22) return 'dinner';
  return 'snack';
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------
export const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
export const r0 = (v) => (v === null || v === undefined ? '–' : Math.round(Number(v)).toLocaleString());
export const r1 = (v) => {
  if (v === null || v === undefined) return '–';
  const n = Math.round(Number(v) * 10) / 10;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};
export function totals(entries) {
  const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, missing: 0 };
  for (const e of entries) {
    t.kcal += Number(e.kcal);
    t.protein_g += Number(e.protein_g ?? 0);
    t.carbs_g += Number(e.carbs_g ?? 0);
    t.fat_g += Number(e.fat_g ?? 0);
    if (e.carbs_g === null || e.fat_g === null) t.missing += 1;
  }
  return t;
}
export function fmtQty(q, unit) {
  if (q === null || q === undefined || q === '') return unit || '';
  const n = Number(q);
  const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  if (!unit) return `×${s}`;
  return ['g', 'ml', 'kg', 'l'].includes(unit) ? `${s}${unit}` : `${s} ${unit}`;
}
// Target that applies on a day, from a list sorted newest first.
export const targetOn = (targets, date) => targets.find((t) => t.starts_on <= date) ?? null;

// 7-day average up to each weigh-in (smooths day-to-day water swings).
export function withAverages(weights) {
  return weights.map((w) => {
    const from = addDays(w.measured_on, -6);
    const win = weights.filter((x) => x.measured_on >= from && x.measured_on <= w.measured_on);
    return { ...w, weight_kg: Number(w.weight_kg), avg: win.reduce((s, x) => s + Number(x.weight_kg), 0) / win.length };
  });
}
