// Demo mode (?demo in the address): made-up food log kept in memory, so the screens can be tried
// without signing in. Nothing is sent anywhere. Same functions as the live api in data.js.
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOffset = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return iso(d);
};
let seq = 0;
const id = () => `demo-${++seq}`;
const now = () => new Date().toISOString();

const FOODS = {
  oats: ['Oatmeal with milk', 60, 'g', 340, 14, 52, 8],
  yogurt: ['Greek yogurt', 200, 'g', 190, 20, 8, 8],
  eggs: ['Eggs', 2, 'piece', 144, 13, 1, 10],
  toast: ['Whole wheat toast', 2, 'slice', 160, 8, 28, 2],
  chicken: ['Chicken breast', 150, 'g', 248, 46, 0, 5],
  rice: ['White rice (cooked)', 150, 'g', 195, 4, 42, 0.5],
  salad: ['Green salad with olive oil', 1, 'portion', 150, 2, 6, 13],
  salmon: ['Salmon', 150, 'g', 270, 30, 0, 17],
  potato: ['Baked sweet potato', 200, 'g', 180, 4, 41, 0.3],
  shake: ['Protein shake', 1, 'serving', 200, 30, 8, 4],
  apple: ['Apple', 1, 'piece', 95, 0.5, 25, 0.3],
  pasta: ['Pasta with tomato sauce', 1, 'portion', 520, 18, 90, 10],
  bar: ['Protein bar', 1, 'piece', 190, 20, 18, 7],
};
const PLANS = [
  [['breakfast', 'oats'], ['lunch', 'chicken'], ['lunch', 'rice'], ['snack', 'shake'], ['dinner', 'salmon'], ['dinner', 'potato']],
  [['breakfast', 'eggs'], ['breakfast', 'toast'], ['lunch', 'pasta'], ['snack', 'apple'], ['dinner', 'chicken'], ['dinner', 'salad']],
  [['breakfast', 'yogurt'], ['lunch', 'chicken'], ['lunch', 'rice'], ['snack', 'bar'], ['dinner', 'pasta']],
];

function entry(date, meal, key) {
  const [name, quantity, unit, kcal, protein_g, carbs_g, fat_g] = FOODS[key];
  return {
    id: id(), eaten_on: date, eaten_at: null, meal, name, quantity, unit, kcal, protein_g, carbs_g, fat_g,
    food_id: null, notes: null, source: 'claude', created_by: 'claude', created_at: now(), deleted_at: null,
  };
}

const db = { entries: [], targets: [], foods: [], weights: [] };
for (let i = -40; i <= -1; i += 1 + (i % 3 === 0 ? 1 : 0)) db.weights.push({ measured_on: dayOffset(i), weight_kg: Math.round((82.6 - i * 0.03 + Math.sin(i) * 0.35) * 10) / 10, deleted_at: null });
for (let i = -13; i <= 0; i++) {
  const plan = PLANS[(i + 30) % PLANS.length];
  const items = i === 0 ? plan.slice(0, 3) : plan;
  for (const [meal, key] of items) db.entries.push(entry(dayOffset(i), meal, key));
}
db.targets.push(
  { id: id(), starts_on: dayOffset(-60), kcal: 2200, protein_g: 160, carbs_g: 230, fat_g: 70, notes: null, deleted_at: null },
  { id: id(), starts_on: dayOffset(-6), kcal: 2000, protein_g: 170, carbs_g: 195, fat_g: 60, notes: null, deleted_at: null },
);
db.foods.push({ id: id(), name: 'Protein shake', serving_quantity: 1, serving_unit: 'serving', kcal: 200, protein_g: 30, carbs_g: 8, fat_g: 4, deleted_at: null });

const clone = (x) => JSON.parse(JSON.stringify(x));
const live = (rows) => rows.filter((r) => !r.deleted_at);
const targetsDesc = () => live(db.targets).sort((a, b) => (a.starts_on < b.starts_on ? 1 : -1));

export const demoApi = {
  async day(date) {
    return {
      weight: live(db.weights).find((w) => w.measured_on === date)?.weight_kg ?? null,
      entries: clone(live(db.entries).filter((e) => e.eaten_on === date)),
      target: clone(targetsDesc().find((t) => t.starts_on <= date) ?? null),
    };
  },
  async range(from, to) {
    const by = new Map();
    for (const e of live(db.entries)) {
      if (e.eaten_on < from || e.eaten_on > to) continue;
      const d = by.get(e.eaten_on) ?? { eaten_on: e.eaten_on, items: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
      d.items += 1;
      d.kcal += e.kcal;
      d.protein_g += e.protein_g ?? 0;
      d.carbs_g += e.carbs_g ?? 0;
      d.fat_g += e.fat_g ?? 0;
      by.set(e.eaten_on, d);
    }
    const days = [...by.values()].sort((a, b) => (a.eaten_on < b.eaten_on ? -1 : 1));
    return { days, targets: clone(targetsDesc().filter((t) => t.starts_on <= to)) };
  },
  async recent() {
    const seen = new Set();
    return clone(live(db.entries).slice().reverse().filter((e) => {
      const k = `${e.name}|${e.quantity}|${e.unit}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }));
  },
  async weights(from, to) {
    return clone(live(db.weights).filter((w) => w.measured_on >= from && w.measured_on <= to).sort((a, b) => (a.measured_on < b.measured_on ? -1 : 1)));
  },
  async logWeight(kg, date) {
    const row = live(db.weights).find((w) => w.measured_on === date);
    if (row) row.weight_kg = kg;
    else db.weights.push({ measured_on: date, weight_kg: kg, deleted_at: null });
    return { logged: { date, weight_kg: kg } };
  },
  async deleteWeight(date) {
    const row = live(db.weights).find((w) => w.measured_on === date);
    if (row) row.deleted_at = now();
    return { deleted: { date } };
  },
  async lookupBarcode(code) {
    const saved = live(db.foods).find((f) => f.barcode === code);
    if (saved) return { source: 'saved', food: { ...clone(saved), quantity: saved.serving_quantity, unit: saved.serving_unit, food_id: saved.id } };
    if (code.endsWith('0')) return null; // lets the demo show "not found"
    return { source: 'off', food: { name: 'Demo protein pudding · Brand', barcode: code, quantity: 100, unit: 'g', kcal: 72, protein_g: 10, carbs_g: 5.5, fat_g: 1, serving: { quantity: 200, label: '200 g' } } };
  },
  async saveFood(fields) {
    let row = live(db.foods).find((f) => (fields.barcode && f.barcode === fields.barcode) || f.name.toLowerCase() === fields.name.toLowerCase());
    if (row) Object.assign(row, fields);
    else db.foods.push((row = { id: id(), deleted_at: null, ...fields }));
    return clone(row);
  },
  async foods() {
    return clone(live(db.foods));
  },
  async addEntry(fields) {
    const row = { id: id(), eaten_at: null, food_id: null, notes: null, source: 'app', created_by: 'user', created_at: now(), deleted_at: null, ...fields };
    db.entries.push(row);
    return clone(row);
  },
  async updateEntry(rowId, fields) {
    const row = db.entries.find((e) => e.id === rowId);
    Object.assign(row, fields);
    return clone(row);
  },
  async addTarget(fields) {
    const row = { id: id(), notes: null, deleted_at: null, ...fields };
    db.targets.push(row);
    return clone(row);
  },
  async updateTarget(rowId, fields) {
    const row = db.targets.find((t) => t.id === rowId);
    Object.assign(row, fields);
    return clone(row);
  },
};

// Sign-in stand-in for the demo.
export const demoAuth = {
  getSession: async () => ({ data: { session: { user: { email: 'demo@example.com' } } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  signOut: async () => location.assign(location.pathname),
  signInWithPassword: async () => ({ error: null }),
};
