import { supabase } from './supabase.js';

// All reads and writes go through the public pantry_* views (row level security applies).
// Rows are never hard-deleted: "remove" sets deleted_at.

export const LOCATIONS = [
  { key: 'fridge', label: 'Fridge' },
  { key: 'freezer', label: 'Freezer' },
  { key: 'counter', label: 'Counter' },
  { key: 'shelf', label: 'Shelf' },
  { key: 'other', label: 'Other' },
];

function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

export async function loadAll() {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const [items, grocery, restock] = await Promise.all([
    supabase.from('pantry_items').select('*').is('deleted_at', null).order('name'),
    supabase
      .from('pantry_grocery_items')
      .select('*')
      .is('deleted_at', null)
      .or(`status.eq.needed,bought_at.gte."${since}"`)
      .order('created_at'),
    supabase.from('pantry_restock').select('*').order('name'),
  ]);
  return { items: check(items), grocery: check(grocery), restock: check(restock) };
}

export const addItem = async (fields) =>
  check(await supabase.from('pantry_items').insert(fields).select().single());

export const updateItem = async (id, fields) =>
  check(await supabase.from('pantry_items').update(fields).eq('id', id).select().single());

export const setWanted = async (ids, wanted = true) =>
  check(await supabase.from('pantry_items').update({ wanted }).in('id', ids).select());

export const removeItem = (id) => updateItem(id, { deleted_at: new Date().toISOString() });
export const restoreItem = (id) => updateItem(id, { deleted_at: null });

export const addGrocery = async (fields) =>
  check(await supabase.from('pantry_grocery_items').insert(fields).select().single());

export const updateGrocery = async (id, fields) =>
  check(await supabase.from('pantry_grocery_items').update(fields).eq('id', id).select().single());

export const removeGrocery = (id) => updateGrocery(id, { deleted_at: new Date().toISOString() });

export const markBought = async (id, addToPantry) =>
  check(await supabase.rpc('pantry_mark_bought', { p_grocery_id: id, p_add_to_pantry: addToPantry }));

// Out of stock = amount 0. A blank amount means "have some, not counted".
export const isOut = (i) => i.quantity !== null && Number(i.quantity) === 0;

// A wanted item is short when it's out, or below the wanted amount.
export const isShort = (i) =>
  i.wanted && (isOut(i) || (i.wanted_quantity !== null && i.quantity !== null && Number(i.quantity) < Number(i.wanted_quantity)));

export const toBuy = (i) =>
  i.wanted_quantity !== null && Number(i.quantity ?? 0) < Number(i.wanted_quantity)
    ? Math.round((Number(i.wanted_quantity) - Number(i.quantity ?? 0)) * 100) / 100
    : null;

// "2 kg rice" -> { quantity: 2, unit: 'kg', name: 'rice' }; "6 eggs" -> { quantity: 6, name: 'eggs' }
const UNITS = /^(kg|g|gr|l|ml|pcs|pc|pack|packs|can|cans|bottle|bottles|bag|bags|box|boxes|jar|jars|x)$/i;
export function parseQuick(text) {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = t.match(/^(\d+(?:[.,]\d+)?)\s*([^\s\d]+)?\s+(.+)$/);
  if (!m) return { name: t };
  const quantity = Number(m[1].replace(',', '.'));
  if (m[2] && UNITS.test(m[2])) {
    const unit = m[2].toLowerCase() === 'x' ? null : m[2].toLowerCase();
    return { name: m[3], quantity, unit };
  }
  return { name: m[2] ? `${m[2]} ${m[3]}` : m[3], quantity };
}

export function fmtQty(q, unit) {
  if (q === null || q === undefined || q === '') return '';
  const n = Number(q);
  const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return unit ? `${s} ${unit}` : s;
}

// Days until a date (YYYY-MM-DD), in local time. Negative = past.
export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const today = new Date();
  const a = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - a) / 86400000);
}

export function expiryLabel(dateStr) {
  const d = daysUntil(dateStr);
  if (d === null) return null;
  if (d < 0) return { text: d === -1 ? 'expired yesterday' : `expired ${-d}d ago`, tone: 'bad' };
  if (d === 0) return { text: 'expires today', tone: 'bad' };
  if (d === 1) return { text: 'expires tomorrow', tone: 'warn' };
  if (d <= 3) return { text: `expires in ${d}d`, tone: 'warn' };
  const [y, m, day] = dateStr.split('-').map(Number);
  return { text: `exp ${day}/${m}${y !== new Date().getFullYear() ? '/' + String(y).slice(2) : ''}`, tone: 'muted' };
}
