// Google Health export for Gym Pal.
//
// Sends each finished workout to the user's Google Health account as an "exercise" data point
// (Google Health API v4, https://developers.google.com/health). Edits are patched and deleted
// workouts are removed, using a data point id we choose ("gympal-<workout id>"), so a workout is
// never sent twice.
//
// Routes (all under /functions/v1/google-health):
//   POST {action:'status'}                     signed-in app: is Google Health set up / connected?
//   POST {action:'start'}                      signed-in app: returns the Google sign-in URL
//   GET  /callback?code&state                  Google sends the browser back here; we store tokens
//                                              and redirect to the app with ?google_health=...
//   POST {action:'sync', time_zone?, resend?}  signed-in app: send new/changed/deleted workouts
//   POST {action:'disconnect'}                 signed-in app: revoke and forget the Google tokens
//
// Tokens live only in google_health_links (service_role), encrypted with a key derived from the
// Google client secret. The workouts are read with the user's own Supabase token, so RLS applies.

export const SCOPE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly';
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
export const HEALTH = 'https://health.googleapis.com/v4';
const EXERCISE = 'users/me/dataTypes/exercise/dataPoints';
const STATE_TTL_MS = 15 * 60_000;
// Workouts are checked for edits for this long after they finish.
const WINDOW_DAYS = 30;
const NOTES_MAX = 1500;

export type Env = {
  supabaseUrl: string;
  apiKey: string; // publishable/anon key: identifies the project for the user's own requests
  serviceKey: string; // service role / secret key: only for the google_health_* tables
  clientId?: string;
  clientSecret?: string;
  appUrl: string; // where the browser goes after Google sign-in
  fetch?: typeof fetch;
  now?: () => number;
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

export const callbackUrl = (env: Env) => `${env.supabaseUrl}/functions/v1/google-health/callback`;
export const dataPointName = (workoutId: string) => `${EXERCISE}/gympal-${workoutId.toLowerCase()}`;

export async function handle(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname.endsWith('/callback')) return callback(url, env);
  if (req.method !== 'POST') return json({ error: 'Not found' }, 404);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const userId = token ? await userFromToken(token, env) : null;
  if (!userId) return json({ error: 'Sign in to Gym Pal first.' }, 401);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    /* empty body */
  }
  const configured = Boolean(env.clientId && env.clientSecret);
  switch (body.action) {
    case 'status':
      return json(await status(userId, env, configured));
    case 'start':
      if (!configured) return json({ error: 'Google Health is not set up on the server yet.' }, 409);
      return json({ url: await startUrl(userId, env) });
    case 'sync':
      if (!configured) return json({ error: 'Google Health is not set up on the server yet.' }, 409);
      return json(await sync(userId, token, env, { timeZone: str(body.time_zone), resend: body.resend === true }));
    case 'disconnect':
      return json(await disconnect(userId, env));
    default:
      return json({ error: 'Unknown action' }, 400);
  }
}

// ---------------------------------------------------------------------------------------------
// Supabase helpers
// ---------------------------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const f = (env: Env) => env.fetch ?? fetch;
const now = (env: Env) => (env.now ? env.now() : Date.now());

function claims(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
  } catch {
    return null;
  }
}

async function userFromToken(token: string, env: Env): Promise<string | null> {
  const c = claims(token);
  // Claude connector (OAuth) tokens carry client_id; they may not link Google accounts.
  if (!c || c.client_id) return null;
  const res = await f(env)(`${env.supabaseUrl}/auth/v1/user`, { headers: { apikey: env.apiKey, authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json();
  return typeof u?.id === 'string' ? u.id : null;
}

function serviceHeaders(env: Env, extra: Record<string, string> = {}) {
  const h: Record<string, string> = { apikey: env.serviceKey, 'content-type': 'application/json', ...extra };
  // Legacy service_role keys are JWTs and go in Authorization; new sb_secret_ keys go in apikey only.
  if (env.serviceKey.startsWith('eyJ')) h.authorization = `Bearer ${env.serviceKey}`;
  return h;
}

async function svc(env: Env, method: string, path: string, body?: unknown, prefer?: string) {
  const res = await f(env)(`${env.supabaseUrl}/rest/v1/${path}`, {
    method,
    headers: serviceHeaders(env, prefer ? { prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`database ${method} ${path.split('?')[0]}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function asUser(env: Env, token: string, path: string) {
  const res = await f(env)(`${env.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: env.apiKey, authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`database GET ${path.split('?')[0]}: ${res.status} ${await res.text()}`);
  return res.json();
}

type Link = {
  user_id: string;
  refresh_token_enc: string;
  access_token_enc: string | null;
  access_expires_at: string | null;
  scope: string | null;
  time_zone: string | null;
  connected_at: string;
  last_sync_at: string | null;
  last_error: string | null;
  needs_reconnect: boolean;
};

async function getLink(userId: string, env: Env): Promise<Link | null> {
  const rows = await svc(env, 'GET', `google_health_links?user_id=eq.${userId}&select=*`);
  return rows?.[0] ?? null;
}
const patchLink = (userId: string, env: Env, patch: Partial<Link>) =>
  svc(env, 'PATCH', `google_health_links?user_id=eq.${userId}`, { ...patch, updated_at: new Date(now(env)).toISOString() });

// ---------------------------------------------------------------------------------------------
// Token encryption (AES-GCM; key = HKDF of the Google client secret)
// ---------------------------------------------------------------------------------------------

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function key(env: Env) {
  const base = await crypto.subtle.importKey('raw', enc.encode(env.clientSecret!), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('gym-pal'), info: enc.encode('google-health tokens v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function seal(plain: string, env: Env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), enc.encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64(out);
}
export async function open(sealed: string, env: Env) {
  const raw = unb64(sealed);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await key(env), raw.slice(12));
  return new TextDecoder().decode(pt);
}

// ---------------------------------------------------------------------------------------------
// Connect / disconnect
// ---------------------------------------------------------------------------------------------

async function status(userId: string, env: Env, configured: boolean) {
  const link = await getLink(userId, env);
  const sent = await svc(env, 'GET', `google_health_exports?user_id=eq.${userId}&sent_at=not.is.null&select=workout_id`);
  return {
    configured,
    connected: Boolean(link),
    connected_at: link?.connected_at ?? null,
    last_sync_at: link?.last_sync_at ?? null,
    last_error: link?.last_error ?? null,
    needs_reconnect: link?.needs_reconnect ?? false,
    sent_count: sent?.length ?? 0,
  };
}

async function startUrl(userId: string, env: Env) {
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
  // Old attempts are useless after 15 minutes; clear them while we're here.
  await svc(env, 'DELETE', `google_health_oauth_states?created_at=lt.${new Date(now(env) - STATE_TTL_MS).toISOString()}`);
  await svc(env, 'POST', 'google_health_oauth_states', { state, user_id: userId, code_verifier: verifier });
  const q = new URLSearchParams({
    client_id: env.clientId!,
    redirect_uri: callbackUrl(env),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent', // always return a refresh token, also when reconnecting
    include_granted_scopes: 'false',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${GOOGLE_AUTH}?${q}`;
}

function backToApp(env: Env, result: string, reason?: string) {
  const u = new URL(env.appUrl);
  u.searchParams.set('google_health', result);
  if (reason) u.searchParams.set('reason', reason);
  return new Response(null, { status: 302, headers: { location: u.toString(), 'cache-control': 'no-store' } });
}

async function callback(url: URL, env: Env): Promise<Response> {
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code');
  if (!env.clientId || !env.clientSecret) return backToApp(env, 'error', 'not_configured');
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(state)) return backToApp(env, 'error', 'bad_state');
  const rows = await svc(env, 'DELETE', `google_health_oauth_states?state=eq.${state}&select=*`, undefined, 'return=representation');
  const st = rows?.[0];
  if (!st || now(env) - new Date(st.created_at).getTime() > STATE_TTL_MS) return backToApp(env, 'error', 'expired');
  if (!code) return backToApp(env, 'error', url.searchParams.get('error') === 'access_denied' ? 'denied' : 'no_code');

  const res = await f(env)(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.clientId,
      client_secret: env.clientSecret,
      redirect_uri: callbackUrl(env),
      grant_type: 'authorization_code',
      code_verifier: st.code_verifier,
    }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.access_token) {
    console.error('google token exchange failed', res.status, tok?.error);
    return backToApp(env, 'error', 'token');
  }
  // Google's consent screen lets people untick a permission; without this one we can't write.
  if (!String(tok.scope ?? '').split(' ').includes(SCOPE)) return backToApp(env, 'error', 'scope');
  if (!tok.refresh_token) return backToApp(env, 'error', 'no_refresh');

  // A Google account needs a Google Health profile before the API accepts it.
  const id = await f(env)(`${HEALTH}/users/me/identity`, { headers: { authorization: `Bearer ${tok.access_token}` } });
  if (!id.ok) {
    const t = await id.text();
    if (t.includes('ACCOUNT_NOT_LINKED')) return backToApp(env, 'error', 'not_linked');
  }

  const at = new Date(now(env)).toISOString();
  await svc(
    env,
    'POST',
    'google_health_links?on_conflict=user_id',
    {
      user_id: st.user_id,
      refresh_token_enc: await seal(tok.refresh_token, env),
      access_token_enc: await seal(tok.access_token, env),
      access_expires_at: new Date(now(env) + (Number(tok.expires_in) || 3600) * 1000).toISOString(),
      scope: tok.scope,
      connected_at: at,
      last_sync_at: null,
      last_error: null,
      needs_reconnect: false,
      updated_at: at,
    },
    'resolution=merge-duplicates',
  );
  return backToApp(env, 'connected');
}

async function disconnect(userId: string, env: Env) {
  const link = await getLink(userId, env);
  if (link && env.clientSecret) {
    try {
      const rt = await open(link.refresh_token_enc, env);
      await f(env)(GOOGLE_REVOKE, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }) });
    } catch (e) {
      console.warn('revoke failed', e instanceof Error ? e.message : e);
    }
  }
  await svc(env, 'DELETE', `google_health_links?user_id=eq.${userId}`);
  // Workouts already in Google Health stay there; the export rows stay too, so a reconnect can
  // still update or remove them.
  return { connected: false };
}

// ---------------------------------------------------------------------------------------------
// Google calls
// ---------------------------------------------------------------------------------------------

class ReconnectNeeded extends Error {}

async function accessToken(link: Link, env: Env, force = false): Promise<string> {
  if (!force && link.access_token_enc && link.access_expires_at && new Date(link.access_expires_at).getTime() - now(env) > 60_000) {
    try {
      return await open(link.access_token_enc, env);
    } catch {
      /* fall through to refresh */
    }
  }
  let refresh: string;
  try {
    refresh = await open(link.refresh_token_enc, env);
  } catch {
    throw new ReconnectNeeded('Stored Google sign-in can no longer be read. Connect again.');
  }
  const res = await f(env)(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.clientId!, client_secret: env.clientSecret!, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.access_token) {
    if (tok.error === 'invalid_grant') throw new ReconnectNeeded('Google sign-in expired. Connect again.');
    throw new Error(`Google token refresh failed (${res.status} ${tok.error ?? ''})`.trim());
  }
  const patch: Partial<Link> = {
    access_token_enc: await seal(tok.access_token, env),
    access_expires_at: new Date(now(env) + (Number(tok.expires_in) || 3600) * 1000).toISOString(),
  };
  if (tok.refresh_token) patch.refresh_token_enc = await seal(tok.refresh_token, env);
  await patchLink(link.user_id, env, patch);
  Object.assign(link, patch);
  return tok.access_token;
}

type GoogleResult = { ok: boolean; status: number; body: Record<string, unknown> };

async function google(env: Env, link: Link, method: string, path: string, body?: unknown): Promise<GoogleResult> {
  let token = await accessToken(link, env);
  for (let attempt = 0; ; attempt++) {
    const res = await f(env)(`${HEALTH}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }
    if (res.status === 401 && attempt === 0) {
      token = await accessToken(link, env, true);
      continue;
    }
    return { ok: res.ok, status: res.status, body: parsed };
  }
}

function googleError(r: GoogleResult): string {
  const e = (r.body.error ?? {}) as Record<string, unknown>;
  const msg = String(e.message ?? r.body.raw ?? '').slice(0, 300);
  if (msg.includes('ACCOUNT_NOT_LINKED') || JSON.stringify(e).includes('ACCOUNT_NOT_LINKED'))
    return 'Your Google account has no Google Health profile yet. Open the Google Health app once, then connect again.';
  return `Google said ${r.status}${e.status ? ` ${e.status}` : ''}${msg ? `: ${msg}` : ''}`;
}

// The operation from create/patch: done with an error means it failed after all.
function operationError(r: GoogleResult): string | null {
  const err = r.body.error as Record<string, unknown> | undefined;
  return r.ok && r.body.done && err ? `Google said: ${String(err.message ?? 'failed')}` : null;
}

// ---------------------------------------------------------------------------------------------
// Building the exercise data point
// ---------------------------------------------------------------------------------------------

type SetRow = { position: number; set_type: string; weight_kg: number | string | null; reps: number | null; seconds: number | null; metres: number | string | null; completed_at: string | null; deleted_at: string | null };
type WorkoutRow = {
  id: string;
  name: string;
  started_at: string;
  finished_at: string | null;
  notes: string | null;
  deleted_at: string | null;
  workout_exercises?: { position: number; deleted_at: string | null; exercises: { name: string } | null; sets: SetRow[] }[];
};

const num = (v: number | string | null) => (v === null || v === undefined ? null : Number(v));
const kg = (v: number) => `${Number.isInteger(v) ? v : Number(v.toFixed(2))} kg`;

function describeSet(s: SetRow): string {
  const w = num(s.weight_kg);
  const m = num(s.metres);
  if (s.reps !== null && s.reps !== undefined) return w ? `${s.reps} × ${kg(w)}` : `${s.reps} reps`;
  if (s.seconds) return w ? `${s.seconds} s × ${kg(w)}` : `${s.seconds} s`;
  if (m) return `${m} m`;
  return w ? kg(w) : 'set';
}

// One line per exercise, e.g. "Back Squat: 4 × 4 × 70 kg (+2 warm-up)".
export function workoutNotes(w: WorkoutRow): string {
  const lines: string[] = [`Gym Pal: ${w.name}`];
  let volume = 0;
  let working = 0;
  const exs = (w.workout_exercises ?? []).filter((e) => !e.deleted_at).sort((a, b) => a.position - b.position);
  for (const e of exs) {
    const sets = (e.sets ?? []).filter((s) => !s.deleted_at && s.completed_at).sort((a, b) => a.position - b.position);
    if (!sets.length) continue;
    const warm = sets.filter((s) => s.set_type === 'warmup');
    const work = sets.filter((s) => !warm.includes(s));
    // Group repeats: 70 kg × 4 four times becomes "4 × 4 × 70 kg".
    const parts: string[] = [];
    for (let i = 0; i < work.length; ) {
      const d = describeSet(work[i]);
      let n = 1;
      while (i + n < work.length && describeSet(work[i + n]) === d) n++;
      parts.push(n > 1 ? `${n} × ${d}` : d);
      i += n;
    }
    for (const s of work) {
      working++;
      const wt = num(s.weight_kg);
      if (wt && wt > 0 && s.reps) volume += wt * s.reps;
    }
    const extra = warm.length ? ` (+${warm.length} warm-up)` : '';
    lines.push(`${e.exercises?.name ?? 'Exercise'}: ${parts.join(', ') || 'warm-up only'}${extra}`);
  }
  if (working) lines.push(`${working} working sets${volume ? `, ${Math.round(volume).toLocaleString('en-US')} kg lifted` : ''}`);
  if (w.notes?.trim()) lines.push('', w.notes.trim());
  const text = lines.join('\n');
  return text.length > NOTES_MAX ? `${text.slice(0, NOTES_MAX - 1)}…` : text;
}

// Offset of a time zone from UTC at a given moment, as a Google Duration ("7200s").
export function utcOffset(iso: string, timeZone?: string | null): string | undefined {
  if (!timeZone) return undefined;
  try {
    const d = new Date(iso);
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    );
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    return `${Math.round((local - Math.floor(d.getTime() / 1000) * 1000) / 1000)}s`;
  } catch {
    return undefined;
  }
}

export function exercisePoint(w: WorkoutRow, timeZone?: string | null) {
  const start = new Date(w.started_at).toISOString();
  const end = new Date(w.finished_at!).toISOString();
  const seconds = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000));
  const interval: Record<string, string> = { startTime: start, endTime: end };
  const so = utcOffset(start, timeZone);
  const eo = utcOffset(end, timeZone);
  if (so) interval.startUtcOffset = so;
  if (eo) interval.endUtcOffset = eo;
  return {
    name: dataPointName(w.id),
    dataSource: { recordingMethod: 'MANUAL' },
    exercise: {
      interval,
      exerciseType: 'STRENGTH_TRAINING',
      displayName: w.name, // Google replaces this with its own name for the type
      activeDuration: `${seconds}s`,
      metricsSummary: {},
      notes: workoutNotes(w),
    },
  };
}

async function hash(v: unknown) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(v))));
  return b64url(d).slice(0, 32);
}

// ---------------------------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------------------------

type Export = { workout_id: string; data_point_name: string | null; payload_hash: string | null; sent_at: string | null; last_error: string | null };

const WORKOUT_SELECT =
  'id,name,started_at,finished_at,notes,deleted_at,workout_exercises(position,deleted_at,exercises(name),sets(position,set_type,weight_kg,reps,seconds,metres,completed_at,deleted_at))';

export async function sync(userId: string, userToken: string, env: Env, opts: { timeZone?: string; resend?: boolean } = {}) {
  const link = await getLink(userId, env);
  if (!link) return { connected: false, sent: 0, updated: 0, removed: 0, failed: 0 };
  const at = new Date(now(env)).toISOString();
  if (opts.timeZone && opts.timeZone !== link.time_zone && isTimeZone(opts.timeZone)) {
    await patchLink(userId, env, { time_zone: opts.timeZone });
    link.time_zone = opts.timeZone;
  }

  const exports: Export[] = await svc(env, 'GET', `google_health_exports?user_id=eq.${userId}&select=workout_id,data_point_name,payload_hash,sent_at,last_error`);
  const byId = new Map(exports.map((e) => [e.workout_id, e]));

  // Workouts finished since connecting, within the edit window.
  const since = new Date(Math.max(new Date(link.connected_at).getTime(), now(env) - WINDOW_DAYS * 86_400_000)).toISOString();
  const recent: WorkoutRow[] = await asUser(
    env,
    userToken,
    `workouts?select=${WORKOUT_SELECT}&user_id=eq.${userId}&finished_at=gte.${encodeURIComponent(since)}&order=finished_at.asc&limit=200`,
  );
  const seen = new Set(recent.map((w) => w.id));
  // Exported workouts outside that list: only need to know whether they were deleted.
  const others = exports.filter((e) => !seen.has(e.workout_id) && e.data_point_name).map((e) => e.workout_id);
  const alive = new Set<string>();
  for (let i = 0; i < others.length; i += 100) {
    const chunk = others.slice(i, i + 100);
    const rows: { id: string; deleted_at: string | null; finished_at: string | null }[] = await asUser(
      env,
      userToken,
      `workouts?select=id,deleted_at,finished_at&id=in.(${chunk.join(',')})`,
    );
    for (const r of rows) if (!r.deleted_at && r.finished_at) alive.add(r.id);
  }

  const result = { connected: true, sent: 0, updated: 0, removed: 0, failed: 0, errors: [] as string[] };
  const remember = async (workoutId: string, patch: Partial<Export>) => {
    await svc(env, 'POST', 'google_health_exports?on_conflict=workout_id', { workout_id: workoutId, user_id: userId, ...patch, updated_at: at }, 'resolution=merge-duplicates');
  };

  try {
    // 1. Deleted (or un-finished) workouts: remove their data points.
    const gone = [
      ...recent.filter((w) => (w.deleted_at || !w.finished_at) && byId.get(w.id)?.data_point_name).map((w) => w.id),
      ...others.filter((id) => !alive.has(id)),
    ];
    if (gone.length) {
      const names = gone.map((id) => byId.get(id)!.data_point_name!);
      const r = await google(env, link, 'POST', `${EXERCISE}:batchDelete`, { names });
      if (r.ok || r.status === 404) {
        await svc(env, 'DELETE', `google_health_exports?user_id=eq.${userId}&workout_id=in.(${gone.join(',')})`);
        result.removed += gone.length;
      } else {
        result.failed += gone.length;
        result.errors.push(googleError(r));
      }
    }

    // 2. New and changed workouts.
    for (const w of recent) {
      if (w.deleted_at || !w.finished_at) continue;
      const point = exercisePoint(w, link.time_zone);
      const h = await hash(point);
      const prev = byId.get(w.id);
      if (prev?.sent_at && prev.payload_hash === h && !opts.resend) continue;

      let r: GoogleResult;
      let created = false;
      if (prev?.data_point_name && prev.sent_at) {
        r = await google(env, link, 'PATCH', prev.data_point_name, point);
        if (r.status === 404) {
          r = await google(env, link, 'POST', EXERCISE, point);
          created = true;
        }
      } else {
        r = await google(env, link, 'POST', EXERCISE, point);
        created = true;
        // Sent before but we lost track (e.g. a timeout): update the existing one instead.
        if (r.status === 409) {
          r = await google(env, link, 'PATCH', point.name, point);
          created = false;
        }
      }
      const err = r.ok ? operationError(r) : googleError(r);
      if (err) {
        result.failed++;
        result.errors.push(`${w.name}: ${err}`);
        await remember(w.id, { last_error: err, data_point_name: prev?.data_point_name ?? null });
        if (r.status === 400 && err.includes('Google Health profile')) break;
        continue;
      }
      await remember(w.id, { data_point_name: point.name, payload_hash: h, sent_at: at, last_error: null });
      if (created) result.sent++;
      else result.updated++;
    }
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      await patchLink(userId, env, { needs_reconnect: true, last_error: e.message, last_sync_at: at });
      return { ...result, needs_reconnect: true, errors: [...result.errors, e.message] };
    }
    throw e;
  }

  await patchLink(userId, env, { last_sync_at: at, last_error: result.errors[0] ?? null, needs_reconnect: false });
  return result;
}

function isTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
