import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, isDemo } from './supabase.js';
import {
  LOCATIONS,
  loadAll,
  addItem,
  updateItem,
  removeItem,
  restoreItem,
  addGrocery,
  updateGrocery,
  removeGrocery,
  markBought,
  setWanted,
  isOut,
  isShort,
  toBuy,
  parseQuick,
  fmtQty,
  expiryLabel,
} from './data.js';

const TITLES = { pantry: 'Current pantry', wanted: 'Wanted pantry', grocery: 'Groceries' };
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')));
const textOrNull = (v) => (v && String(v).trim() ? String(v).trim() : null);

// ---------------------------------------------------------------------------
// Root: sign-in or the app
// ---------------------------------------------------------------------------
export function App() {
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div class="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  return <Pantry email={session.user.email} />;
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(error.message);
  }
  return (
    <form class="signin" onSubmit={submit}>
      <div class="logo">🥫</div>
      <h1>Pantry</h1>
      <p class="muted">Sign in with your Gym Pal account.</p>
      <input type="email" autocomplete="username" placeholder="Email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} required />
      <input type="password" autocomplete="current-password" placeholder="Password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} required />
      {error && <p class="error">{error}</p>}
      <button class="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Main app
// ---------------------------------------------------------------------------
function Pantry({ email }) {
  const [tab, setTab] = useState(() => localStorage.getItem('pantry.tab') || 'pantry');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [sheet, setSheet] = useState(null); // { kind: 'item'|'grocery', row? }
  const [toast, setToast] = useState(null);
  const [menu, setMenu] = useState(false);
  const toastTimer = useRef();

  async function refresh() {
    try {
      setData(await loadAll());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    refresh();
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  useEffect(() => localStorage.setItem('pantry.tab', tab), [tab]);

  function showToast(text, undo) {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }

  // Run a write, then reload. On failure, show it and reload to drop the optimistic change.
  async function run(fn, optimistic) {
    if (optimistic) setData((d) => (d ? optimistic(d) : d));
    try {
      const out = await fn();
      await refresh();
      return out;
    } catch (e) {
      showToast(`Couldn't save: ${e.message}`);
      await refresh();
    }
  }

  const needed = data ? data.grocery.filter((g) => g.status === 'needed').length : 0;
  const onListIds = data ? new Set(data.grocery.filter((g) => g.status === 'needed' && g.pantry_item_id).map((g) => g.pantry_item_id)) : new Set();
  const shortCount = data ? data.items.filter((i) => isShort(i) && !onListIds.has(i.id)).length : 0;

  return (
    <div class="app">
      <header class="top">
        <h1>{TITLES[tab] || 'Pantry'}</h1>
        <button class="icon" aria-label="Menu" onClick={() => setMenu(!menu)}>⋯</button>
        {menu && (
          <div class="menu" onClick={() => setMenu(false)}>
            <div class="menu-card" onClick={(e) => e.stopPropagation()}>
              <p class="muted small">Signed in as {email}</p>
              <button onClick={() => { setMenu(false); refresh(); }}>Refresh</button>
              <button class="danger-text" onClick={() => supabase.auth.signOut()}>Sign out</button>
            </div>
          </div>
        )}
      </header>

      <main>
        {isDemo && <div class="banner demo">Demo with made-up items. Nothing is saved.</div>}
        {error && (
          <div class="banner">
            Couldn't load: {error} <button class="link" onClick={refresh}>Try again</button>
          </div>
        )}
        {!data && !error && <div class="center muted">Loading…</div>}
        {data && tab === 'pantry' && (
          <PantryTab data={data} run={run} setSheet={setSheet} showToast={showToast} />
        )}
        {data && tab === 'wanted' && (
          <WantedTab data={data} run={run} setSheet={setSheet} showToast={showToast} />
        )}
        {data && tab === 'grocery' && (
          <GroceryTab data={data} run={run} setSheet={setSheet} showToast={showToast} />
        )}
      </main>

      {tab === 'pantry' && (
        <button class="fab" aria-label="Add item" onClick={() => setSheet({ kind: 'item' })}>＋</button>
      )}
      {tab === 'wanted' && (
        <button class="fab" aria-label="Add wanted item" onClick={() => setSheet({ kind: 'item', wanted: true })}>＋</button>
      )}

      <nav class="tabs">
        <button class={tab === 'pantry' ? 'on' : ''} onClick={() => setTab('pantry')}>
          <span class="tab-icon">🥫</span>Current
        </button>
        <button class={tab === 'wanted' ? 'on' : ''} onClick={() => setTab('wanted')}>
          <span class="tab-icon">⭐</span>Wanted{shortCount > 0 && <span class="badge warn">{shortCount}</span>}
        </button>
        <button class={tab === 'grocery' ? 'on' : ''} onClick={() => setTab('grocery')}>
          <span class="tab-icon">🛒</span>Groceries{needed > 0 && <span class="badge">{needed}</span>}
        </button>
      </nav>

      {sheet?.kind === 'item' && (
        <ItemSheet
          row={sheet.row}
          presetWanted={!!sheet.wanted}
          onClose={() => setSheet(null)}
          onSave={async (fields) => {
            setSheet(null);
            if (sheet.row) await run(() => updateItem(sheet.row.id, fields));
            else await run(() => addItem(fields));
          }}
          onRemove={async () => {
            const row = sheet.row;
            setSheet(null);
            await run(() => removeItem(row.id), (d) => ({ ...d, items: d.items.filter((i) => i.id !== row.id) }));
            showToast(`Removed ${row.name}`, () => run(() => restoreItem(row.id)));
          }}
          onAddToList={async () => {
            const row = sheet.row;
            setSheet(null);
            await run(() => addGrocery({ name: row.name, quantity: toBuy(row), unit: row.unit, pantry_item_id: row.id }));
            showToast(`${row.name} added to the grocery list`);
          }}
          onList={!!(sheet.row && data?.grocery.some((g) => g.pantry_item_id === sheet.row.id && g.status === 'needed'))}
        />
      )}
      {sheet?.kind === 'grocery' && (
        <GrocerySheet
          row={sheet.row}
          onClose={() => setSheet(null)}
          onSave={async (fields) => {
            setSheet(null);
            await run(() => updateGrocery(sheet.row.id, fields));
          }}
          onRemove={async () => {
            const row = sheet.row;
            setSheet(null);
            await run(() => removeGrocery(row.id), (d) => ({ ...d, grocery: d.grocery.filter((g) => g.id !== row.id) }));
            showToast(`Removed ${row.name} from the list`, () => run(() => updateGrocery(row.id, { deleted_at: null })));
          }}
        />
      )}

      {sheet?.kind === 'pick' && (
        <PickSheet
          items={data.items.filter((i) => !i.wanted).sort(byName)}
          onClose={() => setSheet(null)}
          onSave={async (ids) => {
            setSheet(null);
            if (ids.length) await run(() => setWanted(ids));
            if (ids.length) showToast(`${ids.length} item${ids.length === 1 ? '' : 's'} set to keep in pantry`);
          }}
        />
      )}

      {toast && (
        <div class="toast">
          <span>{toast.text}</span>
          {toast.undo && (
            <button class="link" onClick={() => { toast.undo(); setToast(null); }}>Undo</button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pantry tab: items grouped by where they're kept
// ---------------------------------------------------------------------------
function PantryTab({ data, run, setSheet, showToast }) {
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState(() => JSON.parse(localStorage.getItem('pantry.collapsed') || '{}'));
  useEffect(() => localStorage.setItem('pantry.collapsed', JSON.stringify(collapsed)), [collapsed]);

  const listed = new Set(data.grocery.filter((g) => g.status === 'needed' && g.pantry_item_id).map((g) => g.pantry_item_id));
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? data.items.filter((i) => `${i.name} ${i.category || ''} ${i.notes || ''}`.toLowerCase().includes(s)) : data.items;
  }, [data.items, q]);

  function setQty(item, next) {
    return run(
      () => updateItem(item.id, { quantity: next }),
      (d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, quantity: next } : i)) }),
    );
  }
  function step(item, delta) {
    // A blank amount means "have some": − marks it out, + starts counting at 1.
    if (item.quantity === null) {
      if (delta < 0) {
        setQty(item, 0);
        showToast(`${item.name} ${item.wanted ? 'marked as out' : 'used up'}`, () => setQty(item, null));
      } else setQty(item, 1);
      return;
    }
    const next = Math.max(0, Math.round((Number(item.quantity) + delta) * 100) / 100);
    setQty(item, next);
    if (next === 0) showToast(`${item.name} ${item.wanted ? 'marked as out' : 'used up'}`, () => setQty(item, item.quantity));
  }
  const [kind, setKind] = useState(() => localStorage.getItem('pantry.kind') || 'all');
  useEffect(() => localStorage.setItem('pantry.kind', kind), [kind]);
  const shown = filtered.filter((i) => kind === 'all' || (kind === 'keep' ? i.wanted : !i.wanted));
  const present = shown.filter((i) => !isOut(i));
  const stapleOut = shown.filter((i) => isOut(i) && i.wanted).sort(byName);
  const usedUp = shown.filter((i) => isOut(i) && !i.wanted).sort(byName);
  const keepCount = filtered.filter((i) => i.wanted).length;

  async function remove(item) {
    await run(() => removeItem(item.id), (d) => ({ ...d, items: d.items.filter((i) => i.id !== item.id) }));
    showToast(`Removed ${item.name}`, () => run(() => restoreItem(item.id)));
  }

  return (
    <div>
      <div class="search">
        <input type="search" placeholder={`Search ${data.items.length} items`} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      </div>
      <div class="chips">
        {[
          ['all', `All ${filtered.length}`],
          ['keep', `Keep stocked ${keepCount}`],
          ['demand', `On demand ${filtered.length - keepCount}`],
        ].map(([k, label]) => (
          <button class={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>
      {data.items.length === 0 && <p class="center muted">Nothing here yet. Tap ＋ to add your first item.</p>}
      {data.items.length > 0 && shown.length === 0 && (
        <p class="center muted">{kind === 'keep' ? 'No staples yet. Open an item and choose Keep in pantry.' : 'Nothing bought on demand right now.'}</p>
      )}
      {LOCATIONS.map(({ key, label }) => {
        const rows = present.filter((i) => (i.location || 'other') === key).sort(byName);
        if (rows.length === 0) return null;
        const open = q || !collapsed[key];
        return (
          <section key={key} class="group">
            <button class="group-head" onClick={() => setCollapsed({ ...collapsed, [key]: !collapsed[key] })}>
              <span>{label}</span>
              <span class="muted">{rows.length} {open ? '▾' : '▸'}</span>
            </button>
            {open && (
              <ul class="list">
                {rows.map((item) => {
                  const exp = expiryLabel(item.expires_on);
                  const low = item.low_stock_threshold !== null && Number(item.quantity ?? 0) <= Number(item.low_stock_threshold);
                  return (
                    <li key={item.id} class="row">
                      <button class="row-main" onClick={() => setSheet({ kind: 'item', row: item })}>
                        <span class="name" dir="auto">{item.name}</span>
                        <span class="meta">
                          {kind === 'all' && <KindTag item={item} />}
                          {low && <span class="tag warn">low</span>}
                          {exp && <span class={`tag ${exp.tone}`}>{exp.text}</span>}
                          {listed.has(item.id) && <span class="tag list">on list</span>}
                          {item.category && <span class="muted">{item.category}</span>}
                        </span>
                      </button>
                      <Stepper item={item} step={step} />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
      {stapleOut.length > 0 && (
        <section class="group">
          <div class="group-head static">
            <span>Staples you're out of</span>
            <span class="muted">{stapleOut.length}</span>
          </div>
          <ul class="list">
            {stapleOut.map((item) => (
              <li key={item.id} class="row">
                <button class="row-main" onClick={() => setSheet({ kind: 'item', row: item })}>
                  <span class="name muted" dir="auto">{item.name}</span>
                  <span class="meta">
                    {listed.has(item.id) ? <span class="tag list">on list</span> : <span class="tag bad">out</span>}
                  </span>
                </button>
                <Stepper item={item} step={step} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {usedUp.length > 0 && (
        <section class="group">
          <button class="group-head" onClick={() => setCollapsed({ ...collapsed, out_open: !collapsed.out_open })}>
            <span>Used up (on demand)</span>
            <span class="muted">{usedUp.length} {q || collapsed.out_open ? '▾' : '▸'}</span>
          </button>
          {(q || collapsed.out_open) && (
            <ul class="list">
              {usedUp.map((item) => (
                <li key={item.id} class="row">
                  <button class="row-main" onClick={() => setSheet({ kind: 'item', row: item })}>
                    <span class="name muted" dir="auto">{item.name}</span>
                    {listed.has(item.id) && <span class="meta"><span class="tag list">on list</span></span>}
                  </button>
                  <button class="pill danger-text" onClick={() => remove(item)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Groceries tab: restock suggestions, to buy, bought recently
// ---------------------------------------------------------------------------
function GroceryTab({ data, run, setSheet, showToast }) {
  const [text, setText] = useState('');
  const [toPantry, setToPantry] = useState(() => localStorage.getItem('pantry.toPantry') !== 'no');
  const [showBought, setShowBought] = useState(false);
  useEffect(() => localStorage.setItem('pantry.toPantry', toPantry ? 'yes' : 'no'), [toPantry]);

  const needed = data.grocery.filter((g) => g.status === 'needed');
  const bought = data.grocery
    .filter((g) => g.status === 'bought')
    .sort((a, b) => (b.bought_at || '').localeCompare(a.bought_at || ''));

  async function add(e) {
    e.preventDefault();
    if (!text.trim()) return;
    const fields = parseQuick(text);
    const match = data.items.find((i) => i.name.trim().toLowerCase() === fields.name.trim().toLowerCase());
    if (match) {
      fields.pantry_item_id = match.id;
      if (!fields.unit && match.unit) fields.unit = match.unit;
    }
    setText('');
    await run(() => addGrocery(fields));
  }

  async function buy(g) {
    await run(
      () => markBought(g.id, toPantry),
      (d) => ({
        ...d,
        grocery: d.grocery.map((x) => (x.id === g.id ? { ...x, status: 'bought', bought_at: new Date().toISOString() } : x)),
      }),
    );
    if (toPantry) showToast(`${g.name} is in the pantry now`);
  }

  const restockRow = (r) => ({ name: r.name, quantity: r.to_buy ?? null, unit: r.unit, pantry_item_id: r.id });
  async function addRestock(r) {
    await run(() => addGrocery(restockRow(r)));
  }
  async function addAllRestock() {
    await run(() => Promise.all(data.restock.map((r) => addGrocery(restockRow(r)))));
  }

  return (
    <div>
      <form class="quick-add" onSubmit={add}>
        <input
          dir="auto"
          placeholder="Add to list, e.g. 2 kg rice"
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          enterkeyhint="done"
        />
        <button class="primary" disabled={!text.trim()}>Add</button>
      </form>

      {data.restock.length > 0 && (
        <section class="group">
          <div class="group-head static">
            <span>Staples to restock</span>
            <button class="link" onClick={addAllRestock}>Add all</button>
          </div>
          <ul class="list">
            {data.restock.map((r) => (
              <li key={r.id} class="row">
                <div class="row-main">
                  <span class="name" dir="auto">{r.name}</span>
                  <span class="meta">
                    <RestockReason r={r} />
                    {r.to_buy !== null && <span class="muted">buy {fmtQty(r.to_buy, r.unit)}</span>}
                  </span>
                </div>
                <button class="pill" onClick={() => addRestock(r)}>Add</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section class="group">
        <div class="group-head static">
          <span>To buy</span>
          <label class="switch small">
            <input type="checkbox" checked={toPantry} onChange={(e) => setToPantry(e.currentTarget.checked)} />
            <span>Add to pantry when bought</span>
          </label>
        </div>
        {needed.length === 0 ? (
          <p class="muted pad">The list is empty.</p>
        ) : (
          <ul class="list">
            {needed.map((g) => (
              <li key={g.id} class="row">
                <button class="check" aria-label={`Bought ${g.name}`} onClick={() => buy(g)} />
                <button class="row-main" onClick={() => setSheet({ kind: 'grocery', row: g })}>
                  <span class="name" dir="auto">{g.name}</span>
                  <span class="meta">
                    {g.quantity !== null && <span class="muted">{fmtQty(g.quantity, g.unit)}</span>}
                    {g.notes && <span class="muted" dir="auto">{g.notes}</span>}
                    {g.created_by === 'claude' && <span class="tag list">from Claude</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {bought.length > 0 && (
        <section class="group">
          <button class="group-head" onClick={() => setShowBought(!showBought)}>
            <span>Bought this week</span>
            <span class="muted">{bought.length} {showBought ? '▾' : '▸'}</span>
          </button>
          {showBought && (
            <ul class="list">
              {bought.map((g) => (
                <li key={g.id} class="row done">
                  <span class="check on" />
                  <div class="row-main">
                    <span class="name" dir="auto">{g.name}</span>
                    {g.quantity !== null && <span class="meta muted">{fmtQty(g.quantity, g.unit)}</span>}
                  </div>
                  <button class="pill" onClick={() => run(() => updateGrocery(g.id, { status: 'needed' }))}>Back to list</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Wanted tab: what you want to always have, and what's short
// ---------------------------------------------------------------------------
function WantedTab({ data, run, setSheet, showToast }) {
  const listed = new Set(data.grocery.filter((g) => g.status === 'needed' && g.pantry_item_id).map((g) => g.pantry_item_id));
  const wanted = data.items.filter((i) => i.wanted).sort(byName);
  const short = wanted.filter(isShort);
  const toAdd = short.filter((i) => !listed.has(i.id));
  const stocked = wanted.filter((i) => !isShort(i));

  const row = (i) => ({ name: i.name, quantity: toBuy(i), unit: i.unit, pantry_item_id: i.id });
  async function addAll() {
    await run(() => Promise.all(toAdd.map((i) => addGrocery(row(i)))));
    showToast(`${toAdd.length} item${toAdd.length === 1 ? '' : 's'} added to the grocery list`);
  }

  return (
    <div>
      <p class="intro muted">
        Staples you keep in the pantry. When one runs out or runs short, it goes on the grocery list in one tap.
        Things you buy for a specific dish are on demand and never come back to the list by themselves.
      </p>
      <div class="pad-x">
        <button class="secondary" onClick={() => setSheet({ kind: 'pick' })}>Pick from your current pantry</button>
      </div>
      {wanted.length === 0 && <p class="center muted">Nothing here yet. Pick items above, or tap ＋ for something you don't have yet.</p>}
      {short.length > 0 && (
        <section class="group">
          <div class="group-head static">
            <span>Need to buy</span>
            {toAdd.length > 0 && <button class="link" onClick={addAll}>Add all to list</button>}
          </div>
          <ul class="list">
            {short.map((i) => (
              <li key={i.id} class="row">
                <button class="row-main" onClick={() => setSheet({ kind: 'item', row: i })}>
                  <span class="name" dir="auto">{i.name}</span>
                  <span class="meta"><HaveWant i={i} /></span>
                </button>
                {listed.has(i.id) ? (
                  <span class="tag list">on list</span>
                ) : (
                  <button class="pill" onClick={() => run(() => addGrocery(row(i)))}>Add</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {stocked.length > 0 && (
        <section class="group">
          <div class="group-head static">
            <span>Stocked</span>
            <span class="muted">{stocked.length}</span>
          </div>
          <ul class="list">
            {stocked.map((i) => (
              <li key={i.id} class="row">
                <button class="row-main" onClick={() => setSheet({ kind: 'item', row: i })}>
                  <span class="name" dir="auto">{i.name}</span>
                  <span class="meta"><HaveWant i={i} /></span>
                </button>
                <span class="ok">✓</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function HaveWant({ i }) {
  const have = isOut(i) ? 'out' : i.quantity === null ? 'have some' : `have ${fmtQty(i.quantity, i.unit)}`;
  const want = i.wanted_quantity !== null ? `want ${fmtQty(i.wanted_quantity, i.unit)}` : null;
  return (
    <>
      <span class={`tag ${isOut(i) ? 'bad' : isShort(i) ? 'warn' : ''}`}>{have}</span>
      {want && <span class="muted">{want}</span>}
    </>
  );
}

function RestockReason({ r }) {
  if (r.reason === 'missing') return <span class="tag bad">out</span>;
  if (r.reason === 'below_wanted') return <span class="tag warn">have {fmtQty(r.quantity, r.unit)}, want {fmtQty(r.wanted_quantity, r.unit)}</span>;
  if (r.reason === 'low_stock')
    return <span class="tag warn">{r.quantity === null || Number(r.quantity) === 0 ? 'out' : `${fmtQty(r.quantity, r.unit)} left`}</span>;
  return <span class="tag bad">{expiryLabel(r.expires_on)?.text}</span>;
}

function KindTag({ item }) {
  return item.wanted ? <span class="tag keep">keep stocked</span> : <span class="tag">on demand</span>;
}

function Stepper({ item, step }) {
  return (
    <div class="stepper">
      <button aria-label={`Less ${item.name}`} onClick={() => step(item, -1)} disabled={isOut(item)}>−</button>
      <span class="qty">{item.quantity === null ? 'some' : isOut(item) ? 'out' : fmtQty(item.quantity, item.unit)}</span>
      <button aria-label={`More ${item.name}`} onClick={() => step(item, 1)}>+</button>
    </div>
  );
}

function PickSheet({ items, onClose, onSave }) {
  const [picked, setPicked] = useState(() => new Set());
  const toggle = (id) =>
    setPicked((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  return (
    <Sheet title="Pick wanted items" onClose={onClose}>
      <p class="muted small">Tick the staples you want to always have. The rest stay on demand. You can set amounts on each item after.</p>
      {items.length === 0 ? (
        <p class="muted">Every item is already a staple.</p>
      ) : (
        <ul class="list pick">
          {items.map((i) => (
            <li key={i.id} class="row" onClick={() => toggle(i.id)}>
              <span class={`check ${picked.has(i.id) ? 'on' : ''}`} />
              <span class="name" dir="auto">{i.name}</span>
            </li>
          ))}
        </ul>
      )}
      <div class="sticky-save">
        <button class="primary" disabled={picked.size === 0} onClick={() => onSave([...picked])}>
          {picked.size ? `Keep ${picked.size} in pantry` : 'Pick items'}
        </button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Sheets (edit forms)
// ---------------------------------------------------------------------------
function Sheet({ title, onClose, children }) {
  return (
    <div class="backdrop" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div class="sheet-head">
          <button class="link" onClick={onClose}>Cancel</button>
          <strong>{title}</strong>
          <span style="width:52px" />
        </div>
        {children}
      </div>
    </div>
  );
}

function ItemSheet({ row, presetWanted, onClose, onSave, onRemove, onAddToList, onList }) {
  const [f, setF] = useState(() => ({
    name: row?.name ?? '',
    quantity: row?.quantity ?? (presetWanted ? '0' : ''),
    wanted: row?.wanted ?? !!presetWanted,
    wanted_quantity: row?.wanted_quantity ?? '',
    unit: row?.unit ?? '',
    location: row?.location ?? 'fridge',
    category: row?.category ?? '',
    expires_on: row?.expires_on ?? '',
    low_stock_threshold: row?.low_stock_threshold ?? '',
    notes: row?.notes ?? '',
  }));
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  function save(e) {
    e.preventDefault();
    if (!f.name.trim()) return;
    onSave({
      name: f.name.trim(),
      quantity: numOrNull(f.quantity),
      unit: textOrNull(f.unit),
      location: f.location,
      category: textOrNull(f.category),
      expires_on: f.expires_on || null,
      low_stock_threshold: numOrNull(f.low_stock_threshold),
      notes: textOrNull(f.notes),
      wanted: f.wanted,
      wanted_quantity: f.wanted ? numOrNull(f.wanted_quantity) : null,
    });
  }
  return (
    <Sheet title={row ? 'Edit item' : presetWanted ? 'New wanted item' : 'New item'} onClose={onClose}>
      <form onSubmit={save} class="form">
        <input dir="auto" placeholder="Name" value={f.name} onInput={set('name')} required autoFocus={!row} />
        <div class="seg">
          {LOCATIONS.map(({ key, label }) => (
            <button type="button" class={f.location === key ? 'on' : ''} onClick={() => setF({ ...f, location: key })}>{label}</button>
          ))}
        </div>
        <div class="two">
          <label>Have now<input inputmode="decimal" value={f.quantity} onInput={set('quantity')} placeholder="some" /></label>
          <label>Unit<input value={f.unit} onInput={set('unit')} placeholder="pcs, g, kg…" list="units" /></label>
        </div>
        <p class="hint">Leave the amount blank if you don't count it. 0 means you're out.</p>
        <div class="kind-pick">
          <button type="button" class={f.wanted ? 'on' : ''} onClick={() => setF({ ...f, wanted: true })}>
            <strong>Keep in pantry</strong>
            <span>Restocked when you run out</span>
          </button>
          <button type="button" class={!f.wanted ? 'on' : ''} onClick={() => setF({ ...f, wanted: false })}>
            <strong>Buy on demand</strong>
            <span>Only when a dish needs it</span>
          </button>
        </div>
        {f.wanted && (
          <label>Want to have<input inputmode="decimal" value={f.wanted_quantity} onInput={set('wanted_quantity')} placeholder="any amount" /></label>
        )}
        <datalist id="units">
          {['pcs', 'g', 'kg', 'ml', 'l', 'pack', 'can', 'bottle', 'jar', 'bag'].map((u) => <option value={u} />)}
        </datalist>
        <div class="two">
          <label>Expires<input type="date" value={f.expires_on} onInput={set('expires_on')} /></label>
          <label>Restock at or below<input inputmode="decimal" value={f.low_stock_threshold} onInput={set('low_stock_threshold')} placeholder="–" /></label>
        </div>
        <label>Category<input dir="auto" value={f.category} onInput={set('category')} placeholder="Dairy, spices…" /></label>
        <label>Notes<input dir="auto" value={f.notes} onInput={set('notes')} /></label>
        <button class="primary">{row ? 'Save' : presetWanted ? 'Add to wanted pantry' : 'Add to pantry'}</button>
        {row && (
          <div class="actions">
            <button type="button" onClick={onAddToList} disabled={onList}>{onList ? 'On the grocery list' : 'Add to grocery list'}</button>
            <button type="button" class="danger-text" onClick={onRemove}>Remove from pantry</button>
          </div>
        )}
      </form>
    </Sheet>
  );
}

function GrocerySheet({ row, onClose, onSave, onRemove }) {
  const [f, setF] = useState(() => ({
    name: row.name,
    quantity: row.quantity ?? '',
    unit: row.unit ?? '',
    notes: row.notes ?? '',
  }));
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  function save(e) {
    e.preventDefault();
    if (!f.name.trim()) return;
    onSave({ name: f.name.trim(), quantity: numOrNull(f.quantity), unit: textOrNull(f.unit), notes: textOrNull(f.notes) });
  }
  return (
    <Sheet title="Grocery item" onClose={onClose}>
      <form onSubmit={save} class="form">
        <input dir="auto" placeholder="Name" value={f.name} onInput={set('name')} required />
        <div class="two">
          <label>Amount<input inputmode="decimal" value={f.quantity} onInput={set('quantity')} placeholder="–" /></label>
          <label>Unit<input value={f.unit} onInput={set('unit')} placeholder="pcs, g, kg…" /></label>
        </div>
        <label>Notes<input dir="auto" value={f.notes} onInput={set('notes')} placeholder="Brand, size…" /></label>
        <button class="primary">Save</button>
        <div class="actions">
          <button type="button" class="danger-text" onClick={onRemove}>Remove from list</button>
        </div>
      </form>
    </Sheet>
  );
}
