// Tests for prices-ingest: only this repo's prices-load workflow, with a GitHub-signed OIDC token, may write.
// Run: node --experimental-strip-types --test supabase/tests/prices_ingest_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUDIENCE, ISSUER, handle, verifyGithubToken } from '../functions/prices-ingest/handler.ts';

const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function tok(claims, { kid = 'k1', key = kp.privateKey } = {}) {
  const h = enc({ alg: 'RS256', kid }), p = enc(claims);
  const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`))).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const now = Math.floor(Date.now() / 1000);
const good = { iss: ISSUER, aud: AUDIENCE, exp: now + 300, nbf: now - 10, repository: 'eyal23/gym-pal',
  job_workflow_ref: 'eyal23/gym-pal/.github/workflows/prices-load.yml@refs/heads/main' };
const calls = [];
const env = {
  supabaseUrl: 'https://ref.supabase.co',
  serviceKey: 'sb_secret_x',
  fetch: async (url, init) => {
    if (String(url).endsWith('/.well-known/jwks')) return Response.json({ keys: [jwk] });
    calls.push({ url, init });
    return Response.json({ items: 1 });
  },
};

test('accepts this workflow on main', async () => {
  assert.equal((await verifyGithubToken(env, await tok(good))).ok, true);
});

for (const [name, claims, opts] of [
  ['a fork', { ...good, repository: 'someone/gym-pal' }],
  ['another workflow', { ...good, job_workflow_ref: 'eyal23/gym-pal/.github/workflows/web-app.yml@refs/heads/main' }],
  ['another branch', { ...good, job_workflow_ref: 'eyal23/gym-pal/.github/workflows/prices-load.yml@refs/heads/other' }],
  ['a pull request ref', { ...good, job_workflow_ref: 'eyal23/gym-pal/.github/workflows/prices-load.yml@refs/pull/1/merge' }],
  ['another audience', { ...good, aud: 'sts.amazonaws.com' }],
  ['an expired token', { ...good, exp: now - 120 }],
  ['another issuer', { ...good, iss: 'https://example.com' }],
  ['a key GitHub does not publish', good, { kid: 'nope' }],
  ['a signature from another key', good, { key: other.privateKey }],
]) {
  test(`refuses ${name}`, async () => {
    assert.equal((await verifyGithubToken(env, await tok(claims, opts))).ok, false);
  });
}

test('forwards the body to the matching SQL function with the service key', async () => {
  const res = await handle(new Request('https://ref.supabase.co/functions/v1/prices-ingest/store', {
    method: 'POST', headers: { authorization: `Bearer ${await tok(good)}` }, body: '{"chain_id":"1","store_id":"2"}' }), env);
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).url, 'https://ref.supabase.co/rest/v1/rpc/prices_ingest_store');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { p: { chain_id: '1', store_id: '2' } });
  assert.equal(calls.at(-1).init.headers.apikey, 'sb_secret_x');
});

test('no token, unknown route, GET', async () => {
  const t = await tok(good);
  assert.equal((await handle(new Request('https://x/functions/v1/prices-ingest/store', { method: 'POST', body: '{}' }), env)).status, 401);
  assert.equal((await handle(new Request('https://x/functions/v1/prices-ingest/sql', { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: '{}' }), env)).status, 404);
  assert.equal((await handle(new Request('https://x/functions/v1/prices-ingest/store'), env)).status, 404);
});
