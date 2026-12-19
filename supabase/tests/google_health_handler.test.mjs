// Tests for the Google Health export function with Supabase and Google faked out.
// Run: node --experimental-strip-types --test supabase/tests/google_health_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataPointName, exercisePoint, handle, open, SCOPE, seal, utcOffset, workoutNotes } from '../functions/google-health/handler.ts';

const B = 'https://ref.supabase.co';
const FN = `${B}/functions/v1/google-health`;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tok = (claims) => `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`;
const USER = '11111111-1111-1111-1111-111111111111';
const APP = tok({ sub: USER, role: 'authenticated' });
const CONNECTOR = tok({ sub: USER, role: 'authenticated', client_id: 'claude' });
const W1 = 'aaaaaaaa-0000-0000-0000-000000000001';
const W2 = 'aaaaaaaa-0000-0000-0000-000000000002';

function workout(id, extra = {}) {
  return {
    id,
    user_id: USER,
    name: 'Full Body Strength',
    started_at: '2026-12-19T17:00:00+00:00',
    finished_at: '2026-12-19T18:05:00+00:00',
    notes: null,
    deleted_at: null,
    workout_exercises: [
      {
        position: 1,
        deleted_at: null,
        exercises: { name: 'Squat (Barbell)' },
        sets: [
          { position: 0, set_type: 'warmup', weight_kg: '40.00', reps: 8, seconds: null, metres: null, completed_at: 'x', deleted_at: null },
          ...[1, 2, 3, 4].map((p) => ({ position: p, set_type: 'normal', weight_kg: '70.00', reps: 4, seconds: null, metres: null, completed_at: 'x', deleted_at: null })),
          { position: 5, set_type: 'normal', weight_kg: '70.00', reps: 4, seconds: null, metres: null, completed_at: null, deleted_at: null },
        ],
      },
      {
        position: 2,
        deleted_at: null,
        exercises: { name: 'Plank' },
        sets: [{ position: 1, set_type: 'normal', weight_kg: null, reps: null, seconds: 60, metres: null, completed_at: 'x', deleted_at: null }],
      },
    ],
    ...extra,
  };
}

// A tiny stand-in for PostgREST (service tables + the user's workouts) and Google.
function world({ workouts = [], googleTokenResponse, refreshError } = {}) {
  const db = { google_health_links: [], google_health_oauth_states: [], google_health_exports: [] };
  const google = new Map(); // data point name -> body
  const calls = [];
  let tokenN = 0;
  const filterRows = (rows, params) => {
    let out = rows;
    for (const [k, v] of params) {
      if (['select', 'on_conflict', 'order', 'limit'].includes(k)) continue;
      if (v.startsWith('eq.')) out = out.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith('lt.')) out = out.filter((r) => r[k] < v.slice(3));
      else if (v.startsWith('gte.')) out = out.filter((r) => r[k] && new Date(r[k]) >= new Date(v.slice(4)));
      else if (v === 'not.is.null') out = out.filter((r) => r[k] != null);
      else if (v.startsWith('in.(')) {
        const ids = v.slice(4, -1).split(',');
        out = out.filter((r) => ids.includes(r[k]));
      }
    }
    return out;
  };
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body });
    const h = new Headers(init.headers);
    if (url === `${B}/auth/v1/user`) return h.get('authorization') === `Bearer ${APP}` ? Response.json({ id: USER }) : Response.json({}, { status: 401 });
    if (url.startsWith(`${B}/rest/v1/`)) {
      const u = new URL(url);
      const table = u.pathname.split('/').pop();
      if (table === 'workouts') {
        assert.equal(h.get('authorization'), `Bearer ${APP}`, 'workouts are read with the user token');
        return Response.json(filterRows(workouts, u.searchParams));
      }
      assert.equal(h.get('apikey'), 'service', 'google tables use the service key');
      const rows = db[table];
      if (method === 'GET') return Response.json(filterRows(rows, u.searchParams));
      if (method === 'DELETE') {
        const del = filterRows(rows, u.searchParams);
        db[table] = rows.filter((r) => !del.includes(r));
        return Response.json(del);
      }
      if (method === 'PATCH') {
        for (const r of filterRows(rows, u.searchParams)) Object.assign(r, JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (method === 'POST') {
        const row = JSON.parse(init.body);
        const key = u.searchParams.get('on_conflict');
        const existing = key && rows.find((r) => r[key] === row[key]);
        if (existing) Object.assign(existing, row);
        else rows.push({ created_at: new Date().toISOString(), ...row });
        return new Response('', { status: 201 });
      }
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      const p = new URLSearchParams(init.body);
      if (p.get('grant_type') === 'authorization_code') return Response.json(googleTokenResponse ?? { access_token: 'at0', refresh_token: 'rt0', expires_in: 3600, scope: SCOPE });
      if (refreshError) return Response.json({ error: refreshError }, { status: 400 });
      return Response.json({ access_token: `at${++tokenN}`, expires_in: 3600 });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') return new Response('', { status: 200 });
    if (url === 'https://health.googleapis.com/v4/users/me/identity') return Response.json({ healthUserId: '1' });
    if (url.startsWith('https://health.googleapis.com/v4/')) {
      const path = url.slice('https://health.googleapis.com/v4/'.length);
      if (path.endsWith(':batchDelete')) {
        for (const n of JSON.parse(init.body).names) google.delete(n);
        return Response.json({ done: true });
      }
      const body = init.body ? JSON.parse(init.body) : null;
      if (method === 'POST') {
        if (google.has(body.name)) return Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 });
        google.set(body.name, body);
        return Response.json({ done: true, response: body });
      }
      if (method === 'PATCH') {
        if (!google.has(path)) return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
        google.set(path, body);
        return Response.json({ done: true, response: body });
      }
    }
    return new Response('not found', { status: 404 });
  };
  const env = { supabaseUrl: B, apiKey: 'pk', serviceKey: 'service', clientId: 'cid', clientSecret: 'csecret', appUrl: 'https://app.example/gym-pal/', fetch };
  return { db, google, calls, env };
}

const post = (body, token = APP) =>
  new Request(FN, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

async function connect(w) {
  const res = await handle(post({ action: 'start' }), w.env);
  const url = new URL((await res.json()).url);
  const cb = await handle(new Request(`${FN}/callback?code=abc&state=${url.searchParams.get('state')}`), w.env);
  return { url, cb };
}

test('requires a Gym Pal sign-in, and refuses Claude connector tokens', async () => {
  const w = world();
  assert.equal((await handle(post({ action: 'status' }, null), w.env)).status, 401);
  assert.equal((await handle(post({ action: 'status' }, CONNECTOR), w.env)).status, 401);
  assert.equal((await handle(post({ action: 'status' }), w.env)).status, 200);
});

test('status says when the server has no Google client yet', async () => {
  const w = world();
  const env = { ...w.env, clientId: undefined, clientSecret: undefined };
  const s = await (await handle(post({ action: 'status' }), env)).json();
  assert.equal(s.configured, false);
  assert.equal(s.connected, false);
  assert.equal((await handle(post({ action: 'start' }), env)).status, 409);
});

test('connect: sign-in URL asks only for the write scope, offline, with PKCE; callback stores encrypted tokens', async () => {
  const w = world();
  const { url, cb } = await connect(w);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('scope'), SCOPE);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), `${FN}/callback`);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), 'https://app.example/gym-pal/?google_health=connected');
  const link = w.db.google_health_links[0];
  assert.equal(link.user_id, USER);
  assert.notEqual(link.refresh_token_enc, 'rt0');
  assert.equal(await open(link.refresh_token_enc, w.env), 'rt0');
  assert.equal(w.db.google_health_oauth_states.length, 0, 'state is single use');
  const tokenCall = w.calls.find((c) => c.url === 'https://oauth2.googleapis.com/token');
  assert.ok(new URLSearchParams(tokenCall.body).get('code_verifier'));
  const s = await (await handle(post({ action: 'status' }), w.env)).json();
  assert.equal(s.connected, true);
});

test('callback: a reused or unknown state is refused', async () => {
  const w = world();
  const res = await handle(post({ action: 'start' }), w.env);
  const state = new URL((await res.json()).url).searchParams.get('state');
  await handle(new Request(`${FN}/callback?code=abc&state=${state}`), w.env);
  const again = await handle(new Request(`${FN}/callback?code=abc&state=${state}`), w.env);
  assert.match(again.headers.get('location'), /google_health=error&reason=expired/);
});

test('callback: unticked permission is reported, nothing stored', async () => {
  const w = world({ googleTokenResponse: { access_token: 'a', refresh_token: 'r', scope: 'openid' } });
  const { cb } = await connect(w);
  assert.match(cb.headers.get('location'), /reason=scope/);
  assert.equal(w.db.google_health_links.length, 0);
});

test('callback: user pressed cancel on Google', async () => {
  const w = world();
  const res = await handle(post({ action: 'start' }), w.env);
  const state = new URL((await res.json()).url).searchParams.get('state');
  const cb = await handle(new Request(`${FN}/callback?error=access_denied&state=${state}`), w.env);
  assert.match(cb.headers.get('location'), /reason=denied/);
});

test('sync: sends new workouts once, patches edits, removes deleted ones', async () => {
  const later = (id) => workout(id, { finished_at: '2099-01-01T10:00:00Z', started_at: '2099-01-01T09:00:00Z' });
  const workouts = [later(W1), later(W2)];
  const w = world({ workouts });
  await connect(w);
  // Pretend connected a while ago so the 2099 workouts count as "after connecting".
  w.db.google_health_links[0].connected_at = '2000-01-01T00:00:00Z';
  const env = { ...w.env, now: () => new Date('2099-01-02T00:00:00Z').getTime() };

  let r = await (await handle(post({ action: 'sync', time_zone: 'Asia/Jerusalem' }), env)).json();
  assert.equal(r.sent, 2);
  assert.equal(w.google.size, 2);
  const p = w.google.get(dataPointName(W1));
  assert.equal(p.exercise.exerciseType, 'STRENGTH_TRAINING');
  assert.equal(p.exercise.activeDuration, '3600s');
  assert.equal(p.exercise.interval.startUtcOffset, '7200s');
  assert.equal(p.dataSource.recordingMethod, 'MANUAL');

  r = await (await handle(post({ action: 'sync' }), env)).json();
  assert.equal(r.sent + r.updated, 0, 'unchanged workouts are not sent again');

  workouts[0].name = 'Push Day';
  r = await (await handle(post({ action: 'sync' }), env)).json();
  assert.equal(r.updated, 1);
  assert.match(w.google.get(dataPointName(W1)).exercise.notes, /Push Day/);
  assert.equal(w.google.size, 2, 'an edit never makes a second data point');

  workouts[1].deleted_at = '2099-01-02T00:00:00Z';
  r = await (await handle(post({ action: 'sync' }), env)).json();
  assert.equal(r.removed, 1);
  assert.equal(w.google.size, 1);
  assert.equal(w.db.google_health_exports.length, 1);

  r = await (await handle(post({ action: 'sync', resend: true }), env)).json();
  assert.equal(r.updated, 1, 'send again re-sends what is there');
});

test('sync: workouts finished before connecting are left alone', async () => {
  const w = world({ workouts: [workout(W1, { finished_at: '2020-01-01T10:00:00Z', started_at: '2020-01-01T09:00:00Z' })] });
  await connect(w);
  const r = await (await handle(post({ action: 'sync' }), w.env)).json();
  assert.equal(r.sent, 0);
  assert.equal(w.google.size, 0);
});

test('sync: an expired Google sign-in asks to reconnect', async () => {
  const w = world({ workouts: [workout(W1, { finished_at: '2099-01-01T10:00:00Z', started_at: '2099-01-01T09:00:00Z' })], refreshError: 'invalid_grant' });
  await connect(w);
  const link = w.db.google_health_links[0];
  link.access_expires_at = '2000-01-01T00:00:00Z';
  link.connected_at = '2000-01-01T00:00:00Z';
  const r = await (await handle(post({ action: 'sync' }), { ...w.env, now: () => new Date('2099-01-02T00:00:00Z').getTime() })).json();
  assert.equal(r.needs_reconnect, true);
  assert.equal(link.needs_reconnect, true);
});

test('disconnect revokes and forgets the tokens', async () => {
  const w = world();
  await connect(w);
  await handle(post({ action: 'disconnect' }), w.env);
  assert.equal(w.db.google_health_links.length, 0);
  assert.ok(w.calls.some((c) => c.url === 'https://oauth2.googleapis.com/revoke'));
});

test('notes list the exercises compactly', () => {
  const n = workoutNotes(workout(W1));
  assert.equal(n, ['Gym Pal: Full Body Strength', 'Squat (Barbell): 4 × 4 × 70 kg (+1 warm-up)', 'Plank: 60 s', '5 working sets, 1,120 kg lifted'].join('\n'));
});

test('UTC offsets follow the time zone, including daylight saving', () => {
  assert.equal(utcOffset('2026-12-19T17:00:00Z', 'Asia/Jerusalem'), '7200s');
  assert.equal(utcOffset('2026-07-01T17:00:00Z', 'Asia/Jerusalem'), '10800s');
  assert.equal(utcOffset('2026-07-01T17:00:00Z', undefined), undefined);
  const p = exercisePoint(workout(W1), null);
  assert.equal(p.exercise.interval.startUtcOffset, undefined);
});

test('data point ids fit Google rules (4-63 lowercase letters, digits, hyphens)', async () => {
  const id = dataPointName(W1.toUpperCase()).split('/').pop();
  assert.match(id, /^[a-z0-9-]{4,63}$/);
  assert.equal(await open(await seal('x', { clientSecret: 's' }), { clientSecret: 's' }), 'x');
});
