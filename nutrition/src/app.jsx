import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { auth, isDemo } from './supabase.js';
import { isBarcode } from './off.js';
import {
  MEALS, api, removeEntry, restoreEntry, today, addDays, weekStart, dayLabel, shortDay, dayNum, rangeLabel,
  mealForNow, num, r0, r1, totals, fmtQty, targetOn, withAverages,
} from './data.js';

const MACROS = [
  { key: 'protein_g', label: 'Protein', cls: 'p' },
  { key: 'carbs_g', label: 'Carbs', cls: 'c' },
  { key: 'fat_g', label: 'Fat', cls: 'f' },
];

// ---------------------------------------------------------------------------
// Root: sign-in or the app
// ---------------------------------------------------------------------------
export function App() {
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div class="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  return <Main email={session.user.email} />;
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
    const { error } = await auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(error.message);
  }
  return (
    <form class="signin" onSubmit={submit}>
      <img class="logo-img" src={`${import.meta.env.BASE_URL}icon-512.png`} alt="" />
      <h1>Nutrition</h1>
      <p class="muted">Sign in with your Gym Pal account.</p>
      <input type="email" autocomplete="username" placeholder="Email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} required />
      <input type="password" autocomplete="current-password" placeholder="Password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} required />
      {error && <p class="error">{error}</p>}
      <button class="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Main app: Today and Week tabs
// ---------------------------------------------------------------------------
function Main({ email }) {
  const [tab, setTab] = useState(() => localStorage.getItem('nutrition.tab') || 'today');
  const [date, setDate] = useState(today());
  const [week, setWeek] = useState(weekStart(today()));
  const [dayData, setDayData] = useState(null);
  const [weekData, setWeekData] = useState(null);
  const [error, setError] = useState(null);
  const [sheet, setSheet] = useState(null); // { kind: 'entry', row? } | { kind: 'targets' }
  const [toast, setToast] = useState(null);
  const [menu, setMenu] = useState(false);
  const toastTimer = useRef();

  async function refresh() {
    try {
      const weekEnd = addDays(week, 6);
      const [d, w, weights] = await Promise.all([api.day(date), api.range(week, weekEnd), api.weights(addDays(weekEnd, -55), weekEnd)]);
      setDayData({ date, ...d });
      setWeekData({ from: week, to: weekEnd, ...w, weights });
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    refresh();
  }, [date, week]);
  // Back in the app on a new day while it showed "today": move to the new today.
  const shownToday = useRef(today());
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      const t = today();
      if (t !== shownToday.current) {
        const wasToday = date === shownToday.current;
        shownToday.current = t;
        if (wasToday) {
          setDate(t);
          setWeek(weekStart(t));
          return;
        }
      }
      refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [date, week]);
  useEffect(() => localStorage.setItem('nutrition.tab', tab), [tab]);

  function showToast(text, undo) {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }
  async function run(fn) {
    try {
      const out = await fn();
      await refresh();
      return out;
    } catch (e) {
      showToast(`Couldn't save: ${e.message}`);
      await refresh();
    }
  }

  function openDay(d) {
    setDate(d);
    setTab('today');
  }

  async function saveEntry(fields, row, food) {
    setSheet(null);
    if (row) await run(() => api.updateEntry(row.id, fields));
    else {
      const eaten_at = fields.eaten_on === today() ? new Date().toISOString() : null;
      await run(async () => {
        let food_id = fields.food_id;
        // A scanned product is saved to "my foods" (one serving = the amount logged now), so the next
        // scan of the same barcode, and Claude, find it.
        if (food) food_id = (await api.saveFood(food)).id;
        return api.addEntry({ ...fields, eaten_at, ...(food_id ? { food_id } : {}) });
      });
      if (food) showToast(`Saved ${food.name} to your foods`);
    }
  }
  async function deleteEntry(row) {
    setSheet(null);
    await run(() => removeEntry(row.id));
    showToast(`Removed ${row.name}`, async () => {
      setToast(null);
      await run(() => restoreEntry(row.id));
    });
  }
  async function saveWeight(kg, d) {
    setSheet(null);
    await run(() => api.logWeight(kg, d));
  }
  async function deleteWeight(d) {
    setSheet(null);
    await run(() => api.deleteWeight(d));
  }
  async function saveTargets(fields, current) {
    setSheet(null);
    const starts_on = today();
    if (current && current.starts_on === starts_on) await run(() => api.updateTarget(current.id, fields));
    else await run(() => api.addTarget({ ...fields, starts_on }));
    showToast('Targets saved from today on');
  }

  return (
    <div class="app">
      <header class="top">
        <h1>{tab === 'today' ? dayLabel(date) : 'Week'}</h1>
        <button class="icon" aria-label="Menu" onClick={() => setMenu(!menu)}>⋯</button>
        {menu && (
          <div class="menu" onClick={() => setMenu(false)}>
            <div class="menu-card" onClick={(e) => e.stopPropagation()}>
              <p class="muted small">Signed in as {email}</p>
              <button onClick={() => { setMenu(false); setSheet({ kind: 'targets' }); }}>Daily targets</button>
              <button onClick={() => { setMenu(false); refresh(); }}>Refresh</button>
              <button class="danger-text" onClick={() => auth.signOut()}>Sign out</button>
            </div>
          </div>
        )}
      </header>

      <main>
        {isDemo && <div class="banner demo">Demo with made-up meals. Nothing is saved.</div>}
        {error && (
          <div class="banner">
            Couldn't load: {error} <button class="link" onClick={refresh}>Try again</button>
          </div>
        )}
        {tab === 'today' ? (
          <TodayView date={date} setDate={setDate} data={dayData?.date === date ? dayData : null}
            onEdit={(row) => setSheet({ kind: 'entry', row })}
            onWeight={() => setSheet({ kind: 'weight', date, value: dayData?.weight ?? null })} />
        ) : (
          <WeekView week={week} setWeek={setWeek} data={weekData?.from === week ? weekData : null} onOpenDay={openDay}
            onWeight={() => setSheet({ kind: 'weight', date: today(), value: null })} />
        )}
      </main>

      {tab === 'today' && (
        <button class="fab" aria-label="Add food" onClick={() => setSheet({ kind: 'entry' })}>+</button>
      )}

      <nav class="tabs">
        <button class={tab === 'today' ? 'on' : ''} onClick={() => (tab === 'today' ? setDate(today()) : setTab('today'))}>
          <span class="tab-icon">🍽️</span>Day
        </button>
        <button class={tab === 'week' ? 'on' : ''} onClick={() => (tab === 'week' ? setWeek(weekStart(today())) : setTab('week'))}>
          <span class="tab-icon">📊</span>Week
        </button>
      </nav>

      {sheet?.kind === 'entry' && (
        <EntrySheet row={sheet.row} date={date} onClose={() => setSheet(null)} onSave={saveEntry} onDelete={deleteEntry} />
      )}
      {sheet?.kind === 'weight' && (
        <WeightSheet date={sheet.date} value={sheet.value} onClose={() => setSheet(null)} onSave={saveWeight} onDelete={deleteWeight} />
      )}
      {sheet?.kind === 'targets' && (
        <TargetsSheet onClose={() => setSheet(null)} onSave={saveTargets} />
      )}
      {toast && (
        <div class="toast">
          <span>{toast.text}</span>
          {toast.undo && <button class="link" onClick={toast.undo}>Undo</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day view
// ---------------------------------------------------------------------------
function DateNav({ date, setDate }) {
  const isToday = date === today();
  return (
    <div class="datenav">
      <button class="icon small-icon" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</button>
      <span class="muted">{new Date(`${date}T12:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      {isToday ? <span class="icon small-icon ghost" /> : (
        <button class="icon small-icon" aria-label="Next day" onClick={() => setDate(addDays(date, 1))}>›</button>
      )}
    </div>
  );
}

function Bar({ value, target, cls }) {
  const pct = target ? Math.min(100, (value / target) * 100) : 0;
  const over = target && value > target;
  return (
    <div class="bar">
      <div class={`bar-fill ${cls}${over ? ' over' : ''}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Summary({ entries, target }) {
  const t = totals(entries);
  const left = target ? Number(target.kcal) - t.kcal : null;
  return (
    <section class="card summary">
      <div class="kcal-row">
        <div>
          <div class="big">{r0(t.kcal)}</div>
          <div class="muted small">kcal eaten{target ? ` of ${r0(target.kcal)}` : ''}</div>
        </div>
        {left !== null && (
          <div class="right">
            <div class={`big ${left < 0 ? 'bad' : 'good'}`}>{r0(Math.abs(left))}</div>
            <div class="muted small">{left < 0 ? 'kcal over' : 'kcal left'}</div>
          </div>
        )}
      </div>
      <Bar value={t.kcal} target={target ? Number(target.kcal) : 0} cls="k" />
      <div class="macros">
        {MACROS.map((m) => {
          const goal = target?.[m.key] !== null && target?.[m.key] !== undefined ? Number(target[m.key]) : null;
          const val = t[m.key];
          return (
            <div class="macro" key={m.key}>
              <div class="macro-head">
                <span class={`dot ${m.cls}`} />
                <span>{m.label}</span>
              </div>
              <div class="macro-val">
                <b>{r0(val)}</b>
                <span class="muted">{goal !== null ? ` / ${r0(goal)}g` : 'g'}</span>
              </div>
              {goal !== null && <Bar value={val} target={goal} cls={m.cls} />}
              {goal !== null && (
                <div class="muted tiny">{val <= goal ? `${r0(goal - val)}g left` : `${r0(val - goal)}g over`}</div>
              )}
            </div>
          );
        })}
      </div>
      {t.missing > 0 && <p class="muted tiny note">{t.missing} item{t.missing > 1 ? 's have' : ' has'} no carbs or fat logged.</p>}
    </section>
  );
}

function TodayView({ date, setDate, data, onEdit, onWeight }) {
  return (
    <>
      <DateNav date={date} setDate={setDate} />
      {!data ? (
        <div class="center muted">Loading…</div>
      ) : (
        <>
          <Summary entries={data.entries} target={data.target} />
          <button class="card weight-row" onClick={onWeight}>
            <span>⚖️ Weight</span>
            {data.weight !== null && data.weight !== undefined
              ? <b>{r1(data.weight)} kg</b>
              : <span class="link">Log weight</span>}
          </button>
          {data.entries.length === 0 && (
            <p class="center muted">Nothing logged{date === today() ? ' yet' : ''}. Tell Claude what you ate, or tap +.</p>
          )}
          {MEALS.map((m) => {
            const rows = data.entries.filter((e) => e.meal === m.key);
            if (!rows.length) return null;
            const t = totals(rows);
            return (
              <section class="group" key={m.key}>
                <div class="group-head static">
                  <span>{m.label}</span>
                  <span class="muted small">{r0(t.kcal)} kcal · {r0(t.protein_g)}g protein</span>
                </div>
                <ul class="list">
                  {rows.map((e) => (
                    <li class="row" key={e.id}>
                      <button class="row-main" onClick={() => onEdit(e)}>
                        <span class="name">{e.name}</span>
                        <span class="meta muted">
                          {fmtQty(e.quantity, e.unit) && <span>{fmtQty(e.quantity, e.unit)}</span>}
                          <span class="mac p">P {r1(e.protein_g)}</span>
                          <span class="mac c">C {r1(e.carbs_g)}</span>
                          <span class="mac f">F {r1(e.fat_g)}</span>
                        </span>
                      </button>
                      <span class="kcal">{r0(e.kcal)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Week view
// ---------------------------------------------------------------------------
function WeekChart({ dates, byDate, targets, onOpenDay }) {
  const W = 340;
  const H = 150;
  const top = 14;
  const base = H - 22;
  const vals = dates.map((d) => Number(byDate.get(d)?.kcal ?? 0));
  const tgs = dates.map((d) => Number(targetOn(targets, d)?.kcal ?? 0));
  const max = Math.max(1, ...vals, ...tgs) * 1.08;
  const y = (v) => base - (v / max) * (base - top);
  const bw = W / 7;
  const t = today();
  return (
    <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calories per day">
      {dates.map((d, i) => {
        const v = vals[i];
        const tg = tgs[i];
        const x = i * bw + bw * 0.22;
        const w = bw * 0.56;
        return (
          <g key={d} onClick={() => onOpenDay(d)} class="chart-day">
            <rect x={i * bw} y="0" width={bw} height={H} fill="transparent" />
            {v > 0 && <rect x={x} y={y(v)} width={w} height={base - y(v)} rx="5" class={tg && v > tg ? 'col over' : 'col'} />}
            {tg > 0 && <line x1={i * bw + 4} x2={(i + 1) * bw - 4} y1={y(tg)} y2={y(tg)} class="tline" />}
            <text x={i * bw + bw / 2} y={H - 6} class={`axis${d === t ? ' now' : ''}`} text-anchor="middle">
              {shortDay(d)} {dayNum(d)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function WeekView({ week, setWeek, data, onOpenDay, onWeight }) {
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const isThisWeek = week === weekStart(today());
  if (!data) {
    return (
      <>
        <WeekNav week={week} setWeek={setWeek} isThisWeek={isThisWeek} />
        <div class="center muted">Loading…</div>
      </>
    );
  }
  const byDate = new Map(data.days.map((d) => [d.eaten_on, d]));
  const logged = data.days.filter((d) => d.items > 0);
  const avg = (k) => (logged.length ? logged.reduce((s, d) => s + Number(d[k] ?? 0), 0) / logged.length : null);
  const avgTarget = (k) => {
    const vals = logged.map((d) => targetOn(data.targets, d.eaten_on)?.[k]).filter((v) => v !== null && v !== undefined);
    return vals.length ? vals.reduce((s, v) => s + Number(v), 0) / vals.length : null;
  };
  const over = logged.filter((d) => {
    const tg = targetOn(data.targets, d.eaten_on);
    return tg && Number(d.kcal) > Number(tg.kcal);
  }).length;
  const proteinMet = logged.filter((d) => {
    const tg = targetOn(data.targets, d.eaten_on);
    return tg?.protein_g && Number(d.protein_g) >= Number(tg.protein_g);
  }).length;

  return (
    <>
      <WeekNav week={week} setWeek={setWeek} isThisWeek={isThisWeek} />
      <section class="card">
        <WeekChart dates={dates} byDate={byDate} targets={data.targets} onOpenDay={onOpenDay} />
        <p class="muted tiny legend"><span class="sw col" /> kcal per day <span class="sw tl" /> target · tap a day to open it</p>
      </section>

      <section class="card">
        <div class="card-title">
          Daily average <span class="muted small">{logged.length} of 7 days logged</span>
        </div>
        {logged.length === 0 ? (
          <p class="muted small">Nothing logged this week.</p>
        ) : (
          <>
            <div class="avg-grid">
              <Avg label="Calories" val={avg('kcal')} goal={avgTarget('kcal')} unit="kcal" />
              <Avg label="Protein" val={avg('protein_g')} goal={avgTarget('protein_g')} unit="g" cls="p" />
              <Avg label="Carbs" val={avg('carbs_g')} goal={avgTarget('carbs_g')} unit="g" cls="c" />
              <Avg label="Fat" val={avg('fat_g')} goal={avgTarget('fat_g')} unit="g" cls="f" />
            </div>
            <p class="muted small stat-line">
              Over the calorie target on {over} of {logged.length} days · protein target met on {proteinMet}
            </p>
          </>
        )}
      </section>

      <WeightCard weights={data.weights} to={data.to} onWeight={onWeight} />

      <section class="group">
        <ul class="list">
          {dates.map((d) => {
            const day = byDate.get(d);
            const tg = targetOn(data.targets, d);
            const future = d > today();
            return (
              <li class="row" key={d}>
                <button class="row-main" onClick={() => onOpenDay(d)} disabled={future}>
                  <span class="name">{dayLabel(d)}</span>
                  <span class="meta muted">
                    {day ? (
                      <>
                        <span class="mac p">P {r0(day.protein_g)}</span>
                        <span class="mac c">C {r0(day.carbs_g)}</span>
                        <span class="mac f">F {r0(day.fat_g)}</span>
                      </>
                    ) : (
                      <span>{future ? '' : 'Not logged'}</span>
                    )}
                  </span>
                </button>
                {day && (
                  <span class={`kcal ${tg && Number(day.kcal) > Number(tg.kcal) ? 'bad' : ''}`}>{r0(day.kcal)}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function WeekNav({ week, setWeek, isThisWeek }) {
  return (
    <div class="datenav">
      <button class="icon small-icon" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>‹</button>
      <span class="muted">{isThisWeek ? 'This week · ' : ''}{rangeLabel(week, addDays(week, 6))}</span>
      {isThisWeek ? <span class="icon small-icon ghost" /> : (
        <button class="icon small-icon" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>›</button>
      )}
    </div>
  );
}

function Avg({ label, val, goal, unit, cls }) {
  const diff = goal !== null && val !== null ? val - goal : null;
  return (
    <div class="avg">
      <div class="muted small">{cls && <span class={`dot ${cls}`} />} {label}</div>
      <div class="avg-val">{r0(val)}<span class="muted small"> {unit}</span></div>
      {diff !== null && (
        <div class={`tiny ${unit === 'kcal' ? (diff > 0 ? 'bad' : 'good') : 'muted'}`}>
          {diff >= 0 ? '+' : '−'}{r0(Math.abs(diff))} vs {r0(goal)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add / edit an entry
// ---------------------------------------------------------------------------
const toStr = (v) => (v === null || v === undefined ? '' : String(v));

function EntrySheet({ row, date, onClose, onSave, onDelete }) {
  const [f, setF] = useState(() => ({
    name: row?.name ?? '',
    meal: row?.meal ?? (date === today() ? mealForNow() : 'snack'),
    eaten_on: row?.eaten_on ?? date,
    quantity: toStr(row?.quantity),
    unit: row?.unit ?? '',
    kcal: toStr(row?.kcal),
    protein_g: toStr(row?.protein_g),
    carbs_g: toStr(row?.carbs_g),
    fat_g: toStr(row?.fat_g),
    notes: row?.notes ?? '',
  }));
  const [base, setBase] = useState(null); // macros of a picked item, to scale with the amount
  const [recent, setRecent] = useState([]);
  const [foods, setFoods] = useState([]);
  const [focus, setFocus] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState(null); // { barcode, source: 'saved'|'off'|'none'|'looking'|'error', error? }
  const [keepFood, setKeepFood] = useState(true);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.currentTarget.value }));

  async function onCode(code) {
    setScanning(false);
    setScan({ barcode: code, source: 'looking' });
    try {
      const r = await api.lookupBarcode(code);
      if (!r) {
        setScan({ barcode: code, source: 'none' });
        return;
      }
      const s = r.food;
      // Products from Open Food Facts come per 100 g/ml: start at one serving when it's known.
      const qty = r.source === 'off' && s.serving?.quantity ? s.serving.quantity : s.quantity;
      pick(s, qty);
      setScan({ barcode: code, source: r.source, serving: s.serving?.label ?? null });
    } catch (e) {
      setScan({ barcode: code, source: 'error', error: e.message });
    }
  }

  useEffect(() => {
    if (row) return;
    api.recent().then(setRecent).catch(() => {});
    api.foods().then(setFoods).catch(() => {});
  }, []);

  const suggestions = useMemo(() => {
    const q = f.name.trim().toLowerCase();
    if (!q || base) return [];
    const saved = foods.filter((x) => x.name.toLowerCase().includes(q)).map((x) => ({
      name: x.name, quantity: x.serving_quantity, unit: x.serving_unit, kcal: x.kcal, protein_g: x.protein_g,
      carbs_g: x.carbs_g, fat_g: x.fat_g, food_id: x.id, saved: true,
    }));
    const past = recent.filter((x) => x.name.toLowerCase().includes(q));
    return [...saved, ...past].slice(0, 6);
  }, [f.name, recent, foods, base]);

  function pick(s, qty) {
    setBase(s);
    const k = qty !== undefined && num(s.quantity) && qty !== null ? Number(qty) / Number(s.quantity) : 1;
    const sc = (v) => (v === null || v === undefined ? '' : String(Math.round(Number(v) * k * 10) / 10));
    setF((x) => ({
      ...x, name: s.name, quantity: toStr(qty ?? s.quantity), unit: s.unit ?? '', kcal: sc(s.kcal),
      protein_g: sc(s.protein_g), carbs_g: sc(s.carbs_g), fat_g: sc(s.fat_g),
    }));
  }
  // Changing the amount of a picked item scales its macros.
  function setQty(e) {
    const v = e.currentTarget.value;
    setF((x) => {
      const next = { ...x, quantity: v };
      const q = num(v);
      if (base && num(base.quantity) && q !== null) {
        const k = q / Number(base.quantity);
        for (const m of ['kcal', 'protein_g', 'carbs_g', 'fat_g']) {
          if (base[m] !== null && base[m] !== undefined) next[m] = String(Math.round(Number(base[m]) * k * 10) / 10);
        }
      }
      return next;
    });
  }

  const valid = f.name.trim() && num(f.kcal) !== null && num(f.kcal) >= 0;
  function submit(e) {
    e.preventDefault();
    if (!valid) return;
    const fields = {
      name: f.name.trim(), meal: f.meal, eaten_on: f.eaten_on, quantity: num(f.quantity), unit: f.unit.trim() || null,
      kcal: num(f.kcal), protein_g: num(f.protein_g), carbs_g: num(f.carbs_g), fat_g: num(f.fat_g),
      notes: f.notes.trim() || null, ...(base?.food_id && !row ? { food_id: base.food_id } : {}),
    };
    const saveScanned = !row && scan && ['off', 'none'].includes(scan.source) && keepFood;
    onSave(fields, row, saveScanned ? {
      name: fields.name, barcode: scan.barcode, serving_quantity: fields.quantity, serving_unit: fields.unit,
      kcal: fields.kcal, protein_g: fields.protein_g, carbs_g: fields.carbs_g, fat_g: fields.fat_g,
    } : null);
  }

  return (
    <div class="backdrop" onClick={onClose}>
      <form class="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div class="sheet-head">
          <button type="button" class="link" onClick={onClose}>Cancel</button>
          <b>{row ? 'Edit item' : 'Add food'}</b>
          <button class="link" disabled={!valid || scanning}>Save</button>
        </div>
        {scanning && <Scanner onCode={onCode} onCancel={() => setScanning(false)} />}
        <div class="form" style={scanning ? { display: 'none' } : undefined}>
          {!row && (
            <button type="button" class="secondary scan-btn" onClick={() => setScanning(true)}>
              ▦ Scan a barcode
            </button>
          )}
          {scan && <ScanNote scan={scan} />}
          <label>
            What
            <input value={f.name} onInput={(e) => { setBase(null); set('name')(e); }} onFocus={() => setFocus(true)}
              placeholder="e.g. Chicken breast" autofocus={!row} />
          </label>
          {focus && suggestions.length > 0 && (
            <ul class="suggest">
              {suggestions.map((s, i) => (
                <li key={i}>
                  <button type="button" onClick={() => pick(s)}>
                    <span>{s.name} <span class="muted small">{fmtQty(s.quantity, s.unit)}</span></span>
                    <span class="muted small">{s.saved ? '★ ' : ''}{r0(s.kcal)} kcal · P {r1(s.protein_g)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div class="seg">
            {MEALS.map((m) => (
              <button type="button" key={m.key} class={f.meal === m.key ? 'on' : ''} onClick={() => setF((x) => ({ ...x, meal: m.key }))}>
                {m.label}
              </button>
            ))}
          </div>
          <div class="two">
            <label>Amount<input inputMode="decimal" value={f.quantity} onInput={setQty} placeholder="150" /></label>
            <label>Unit<input value={f.unit} onInput={set('unit')} placeholder="g, piece, serving" /></label>
          </div>
          <div class="two">
            <label>Calories (kcal)<input inputMode="decimal" value={f.kcal} onInput={set('kcal')} required /></label>
            <label>Protein (g)<input inputMode="decimal" value={f.protein_g} onInput={set('protein_g')} /></label>
          </div>
          <div class="two">
            <label>Carbs (g)<input inputMode="decimal" value={f.carbs_g} onInput={set('carbs_g')} /></label>
            <label>Fat (g)<input inputMode="decimal" value={f.fat_g} onInput={set('fat_g')} /></label>
          </div>
          <label>Day<input type="date" value={f.eaten_on} max={today()} onInput={set('eaten_on')} /></label>
          <label>Notes<input value={f.notes} onInput={set('notes')} placeholder="Optional" /></label>
          {scan && ['off', 'none'].includes(scan.source) && (
            <label class="check-row">
              <input type="checkbox" checked={keepFood} onChange={(e) => setKeepFood(e.currentTarget.checked)} />
              Save to my foods, so the next scan finds it
            </label>
          )}
          {!row && !scan && <p class="hint">Tip: tell Claude what you ate and it works out the macros for you.</p>}
          {row && (
            <div class="actions">
              <button type="button" class="danger-text" onClick={() => onDelete(row)}>Remove item</button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Daily targets
// ---------------------------------------------------------------------------
function TargetsSheet({ onClose, onSave }) {
  const [current, setCurrent] = useState(undefined);
  const [f, setF] = useState(null);
  useEffect(() => {
    api.range(today(), today()).then(({ targets }) => {
      const t = targets[0] ?? null;
      setCurrent(t);
      setF({ kcal: toStr(t?.kcal), protein_g: toStr(t?.protein_g), carbs_g: toStr(t?.carbs_g), fat_g: toStr(t?.fat_g) });
    });
  }, []);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.currentTarget.value }));
  const valid = f && num(f.kcal) > 0;
  function submit(e) {
    e.preventDefault();
    if (!valid) return;
    onSave({ kcal: num(f.kcal), protein_g: num(f.protein_g), carbs_g: num(f.carbs_g), fat_g: num(f.fat_g) }, current);
  }
  return (
    <div class="backdrop" onClick={onClose}>
      <form class="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div class="sheet-head">
          <button type="button" class="link" onClick={onClose}>Cancel</button>
          <b>Daily targets</b>
          <button class="link" disabled={!valid}>Save</button>
        </div>
        {!f ? (
          <p class="muted">Loading…</p>
        ) : (
          <div class="form">
            <p class="hint">
              {current ? `In use since ${new Date(`${current.starts_on}T12:00`).toLocaleDateString()}. ` : ''}
              New targets apply from today; past days keep the targets they had.
            </p>
            <div class="two">
              <label>Calories (kcal)<input inputMode="decimal" value={f.kcal} onInput={set('kcal')} required /></label>
              <label>Protein (g)<input inputMode="decimal" value={f.protein_g} onInput={set('protein_g')} /></label>
            </div>
            <div class="two">
              <label>Carbs (g)<input inputMode="decimal" value={f.carbs_g} onInput={set('carbs_g')} /></label>
              <label>Fat (g)<input inputMode="decimal" value={f.fat_g} onInput={set('fat_g')} /></label>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Weight
// ---------------------------------------------------------------------------
function WeightCard({ weights, to, onWeight }) {
  const pts = withAverages(weights);
  const from = addDays(to, -55);
  const last = pts[pts.length - 1];
  // Change in the 7-day average over the last 4 weeks of the shown range.
  const monthAgo = pts.filter((p) => p.measured_on <= addDays(to, -28)).pop() ?? pts[0];
  const change = last && monthAgo && last !== monthAgo ? last.avg - monthAgo.avg : null;
  const W = 340;
  const H = 120;
  const span = 55;
  const x = (d) => 6 + ((W - 12) * ((new Date(`${d}T12:00`) - new Date(`${from}T12:00`)) / 86400000)) / span;
  const vals = pts.flatMap((p) => [p.weight_kg, p.avg]);
  const lo = Math.min(...vals) - 0.4;
  const hi = Math.max(...vals) + 0.4;
  const y = (v) => 10 + (H - 30) * (1 - (v - lo) / (hi - lo || 1));
  return (
    <section class="card">
      <div class="card-title">
        Weight <button class="link small" onClick={onWeight}>Log today</button>
      </div>
      {!pts.length ? (
        <p class="muted small">No weigh-ins in the last 8 weeks. Tell Claude your weight, or tap Log today.</p>
      ) : (
        <>
          <div class="kcal-row">
            <div>
              <div class="big">{r1(last.weight_kg)}<span class="muted small"> kg</span></div>
              <div class="muted small">{dayLabel(last.measured_on)} · 7-day avg {r1(last.avg)}</div>
            </div>
            {change !== null && (
              <div class="right">
                <div class="big">{change > 0 ? '+' : change < 0 ? '−' : ''}{r1(Math.abs(change))}</div>
                <div class="muted small">kg, 7-day avg over 4 weeks</div>
              </div>
            )}
          </div>
          <svg class="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Weight over 8 weeks">
            <polyline class="wline" points={pts.map((p) => `${x(p.measured_on)},${y(p.avg)}`).join(' ')} />
            {pts.map((p) => <circle key={p.measured_on} class="wdot" cx={x(p.measured_on)} cy={y(p.weight_kg)} r="2.6" />)}
            <text x="6" y={H - 4} class="axis">{rangeLabel(from, to).split(' – ')[0].split('–')[0]}</text>
            <text x={W - 6} y={H - 4} class="axis" text-anchor="end">{dayLabel(to) === 'Today' ? 'Today' : dayLabel(to)}</text>
          </svg>
          <p class="muted tiny legend"><span class="sw wl" /> 7-day average <span class="sw wd" /> weigh-in</p>
        </>
      )}
    </section>
  );
}

function WeightSheet({ date, value, onClose, onSave, onDelete }) {
  const [kg, setKg] = useState(value !== null && value !== undefined ? String(value) : '');
  const [d, setD] = useState(date);
  const v = num(kg);
  const valid = v !== null && v >= 25 && v <= 350;
  function submit(e) {
    e.preventDefault();
    if (valid) onSave(v, d);
  }
  return (
    <div class="backdrop" onClick={onClose}>
      <form class="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div class="sheet-head">
          <button type="button" class="link" onClick={onClose}>Cancel</button>
          <b>Weight</b>
          <button class="link" disabled={!valid}>Save</button>
        </div>
        <div class="form">
          <div class="two">
            <label>Weight (kg)<input inputMode="decimal" value={kg} onInput={(e) => setKg(e.currentTarget.value)} autofocus placeholder="82.5" /></label>
            <label>Day<input type="date" value={d} max={today()} onInput={(e) => setD(e.currentTarget.value)} /></label>
          </div>
          <p class="hint">Shared with Gym Pal. One weigh-in per day; saving again replaces it.</p>
          {value !== null && value !== undefined && (
            <div class="actions">
              <button type="button" class="danger-text" onClick={() => onDelete(date)}>Remove this weigh-in</button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Barcode scanning (camera, read on the phone; macros from Open Food Facts)
// ---------------------------------------------------------------------------
function ScanNote({ scan }) {
  if (scan.source === 'looking') return <p class="scan-note muted">Looking up {scan.barcode}…</p>;
  if (scan.source === 'saved') return <p class="scan-note good">From your saved foods ({scan.barcode}). Change the amount if needed.</p>;
  if (scan.source === 'off') {
    return (
      <p class="scan-note">
        Found on Open Food Facts ({scan.barcode}). {scan.serving ? `It starts at one serving (${scan.serving}).` : 'It starts at 100 g.'} Change the amount and the macros follow. Check them against the label.
      </p>
    );
  }
  if (scan.source === 'none') return <p class="scan-note warn">{scan.barcode} isn't on Open Food Facts. Fill it in from the label, or ask Claude.</p>;
  return <p class="scan-note bad">Couldn't look up {scan.barcode}: {scan.error}</p>;
}

function Scanner({ onCode, onCancel }) {
  const video = useRef();
  const [error, setError] = useState(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    let controls;
    let done = false;
    (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128,
        ]]]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } } },
          video.current,
          (result) => {
            if (!result || done) return;
            const text = result.getText();
            if (!isBarcode(text)) return;
            done = true;
            controls?.stop();
            navigator.vibrate?.(40);
            onCode(text);
          },
        );
        if (done) controls.stop();
      } catch (e) {
        setError(e?.name === 'NotAllowedError'
          ? 'Camera access was turned off for this app. Allow the camera in your phone settings, or type the number below.'
          : 'The camera is not available here. Type the number under the barcode below.');
      }
    })();
    return () => {
      done = true;
      controls?.stop();
    };
  }, []);
  return (
    <div class="scanner">
      {!error && (
        <div class="viewfinder">
          <video ref={video} playsInline muted autoPlay />
          <div class="frame" />
        </div>
      )}
      {error ? <p class="scan-note warn">{error}</p> : <p class="hint">Point the camera at the barcode.</p>}
      <div class="quick-add manual">
        <input inputMode="numeric" placeholder="Or type the barcode number" value={typed} onInput={(e) => setTyped(e.currentTarget.value.replace(/\D/g, ''))} />
        <button type="button" class="pill" disabled={!isBarcode(typed)} onClick={() => onCode(typed)}>Look up</button>
      </div>
      <button type="button" class="secondary" onClick={onCancel}>Back</button>
    </div>
  );
}
