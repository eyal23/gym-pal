// Demo mode (?demo in the address): a stand-in for the Supabase client with made-up rows kept in
// memory, so the screens can be tried without signing in. Nothing is sent anywhere.
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
let seq = 0;
const id = () => `demo-${++seq}`;
const now = () => new Date().toISOString();
const item = (name, location, quantity = null, unit = null, extra = {}) => ({
  id: id(), name, location, quantity, unit, category: null, expires_on: null, low_stock_threshold: null,
  notes: null, created_by: 'user', created_at: now(), updated_at: now(), deleted_at: null, wanted: false,
  wanted_quantity: null, ...extra,
});

const db = {
  pantry_items: [
    item('Eggs', 'fridge', 6, 'pcs', { wanted: true, wanted_quantity: 12, category: 'Dairy' }),
    item('Chicken breast', 'freezer', 0, 'kg', { wanted: true, wanted_quantity: 1 }),
    item('Salt', 'shelf', null, null, { wanted: true }),
    item('Milk 3%', 'fridge', 1, 'l', { expires_on: day(2), category: 'Dairy', wanted: true }),
    item('Sweet cream', 'fridge', 0, null),
    item('Fresh basil', 'fridge', 1, 'bunch', { expires_on: day(1) }),
    item('Cottage cheese 5%', 'fridge', 1, null, { expires_on: day(9) }),
    item('Parsley', 'fridge'),
    item('Pargiyot', 'freezer', 600, 'g'),
    item('Green beans', 'freezer'),
    item('Banana', 'counter', 2, 'pcs'),
    item('Rice', 'shelf', 1, 'kg', { wanted: true, wanted_quantity: 1 }),
    item('Olive oil', 'shelf'),
    item('Cumin', 'shelf'),
  ],
  pantry_grocery_items: [],
};
const g = (name, quantity = null, unit = null) => ({
  id: id(), name, quantity, unit, status: 'needed', pantry_item_id: null, notes: null, created_by: 'user',
  created_at: now(), updated_at: now(), bought_at: null, deleted_at: null,
});
db.pantry_grocery_items.push(g('Tomatoes', 1, 'kg'), g('Tahini'), { ...g('Pita'), created_by: 'claude' });

// Same rules as the database view pantry.restock_candidates.
function restock() {
  const reason = (i) => {
    const q = i.quantity === null ? null : Number(i.quantity);
    if (i.wanted && q === 0) return 'missing';
    if (i.wanted && i.wanted_quantity !== null && q !== null && q < i.wanted_quantity) return 'below_wanted';
    if (i.low_stock_threshold !== null && (q ?? 0) <= i.low_stock_threshold) return 'low_stock';
    if (i.wanted && i.expires_on && i.expires_on <= day(3)) return 'expiring';
    return null;
  };
  return db.pantry_items
    .filter((i) => !i.deleted_at && reason(i))
    .filter((i) => !db.pantry_grocery_items.some((x) => x.pantry_item_id === i.id && x.status === 'needed' && !x.deleted_at))
    .map((i) => ({
      ...i,
      reason: reason(i),
      to_buy: i.wanted_quantity !== null && Number(i.quantity ?? 0) < i.wanted_quantity ? i.wanted_quantity - Number(i.quantity ?? 0) : null,
    }));
}

function query(table) {
  const st = { op: 'select', filters: [], payload: null, single: false };
  const b = {
    select: () => b,
    order: () => b,
    is: (c, v) => (st.filters.push((r) => r[c] === v), b),
    eq: (c, v) => (st.filters.push((r) => r[c] === v), b),
    in: (c, vs) => (st.filters.push((r) => vs.includes(r[c])), b),
    or: () => (st.filters.push((r) => r.status === 'needed' || (r.bought_at && Date.now() - Date.parse(r.bought_at) < 7 * 86400000)), b),
    insert: (p) => ((st.op = 'insert'), (st.payload = p), b),
    update: (p) => ((st.op = 'update'), (st.payload = p), b),
    single: () => ((st.single = true), b),
    then: (res, rej) => Promise.resolve().then(run).then(res, rej),
  };
  function run() {
    if (table === 'pantry_restock') return { data: restock(), error: null };
    const rows = db[table];
    if (st.op === 'insert') {
      const base = table === 'pantry_items'
        ? item('', 'shelf')
        : g('');
      const row = { ...base, ...st.payload };
      if (row.status === 'bought') row.bought_at = now();
      rows.push(row);
      return { data: st.single ? row : [row], error: null };
    }
    let out = rows.filter((r) => st.filters.every((f) => f(r)));
    if (st.op === 'update') {
      out.forEach((r) => {
        Object.assign(r, st.payload, { updated_at: now() });
        if ('status' in st.payload) r.bought_at = r.status === 'bought' ? now() : null;
      });
    }
    out = out.map((r) => ({ ...r })).sort((a, b) => a.name.localeCompare(b.name));
    return { data: st.single ? out[0] : out, error: null };
  }
  return b;
}

const session = { user: { email: 'demo@example.com' } };
const listeners = new Set();

export const demoClient = {
  from: query,
  rpc: async (_fn, { p_grocery_id, p_add_to_pantry }) => {
    const gr = db.pantry_grocery_items.find((x) => x.id === p_grocery_id);
    gr.status = 'bought';
    gr.bought_at = now();
    if (!p_add_to_pantry) return { data: null, error: null };
    let it = db.pantry_items.find((i) => i.id === gr.pantry_item_id) ||
      db.pantry_items.find((i) => !i.deleted_at && i.name.toLowerCase() === gr.name.toLowerCase());
    if (!it) db.pantry_items.push((it = item(gr.name, 'shelf', gr.quantity, gr.unit)));
    else if (gr.quantity !== null) it.quantity = Number(it.quantity ?? 0) + Number(gr.quantity);
    else if (Number(it.quantity) === 0) it.quantity = null;
    it.deleted_at = null;
    gr.pantry_item_id = it.id;
    return { data: it.id, error: null };
  },
  auth: {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: (cb) => (listeners.add(cb), { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } }),
    signOut: async () => (location.href = location.pathname),
    signInWithPassword: async () => ({ error: null }),
  },
};
