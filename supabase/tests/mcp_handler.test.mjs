// Tests for the connector's HTTP/MCP layer with Supabase faked out.
// Run: node --experimental-strip-types --test supabase/tests/mcp_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, mcpPath, TOOLS } from '../functions/gym-pal-mcp/handler.ts';

const B = 'https://ref.supabase.co';
const MCP = `${B}/functions/v1/gym-pal-mcp`;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tok = (claims) => `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`;
const USER = '11111111-1111-1111-1111-111111111111';
const CONNECTOR = tok({ sub: USER, role: 'authenticated', client_id: 'claude' });
const APP = tok({ sub: USER, role: 'authenticated' });

function fakeSupabase(log = []) {
  return async (url, init = {}) => {
    log.push({ url, init });
    const auth = new Headers(init.headers).get('authorization');
    if (url.endsWith('/auth/v1/user')) {
      return auth === `Bearer ${CONNECTOR}` || auth === `Bearer ${APP}`
        ? Response.json({ id: USER })
        : Response.json({ msg: 'bad jwt' }, { status: 401 });
    }
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      if (fn === 'mcp_create_planned_session' && !JSON.parse(init.body).p_plan.exercises?.length)
        return Response.json({ message: 'exercises must be a non-empty list' }, { status: 400 });
      return Response.json({ fn, args: JSON.parse(init.body) });
    }
    return new Response('not found', { status: 404 });
  };
}
const env = (log) => ({ supabaseUrl: B, apiKey: 'pk', fetch: fakeSupabase(log) });
const post = (body, token = CONNECTOR) =>
  new Request(MCP, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

test('no token: 401 pointing at protected resource metadata', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null), env());
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), new RegExp(`resource_metadata="${MCP}/.well-known/oauth-protected-resource"`));
});

test('protected resource metadata names the Supabase Auth issuer and the exact MCP URL', async () => {
  const res = await handle(new Request(`${B}/gym-pal-mcp/.well-known/oauth-protected-resource`), env());
  const j = await res.json();
  assert.equal(res.status, 200);
  assert.equal(j.resource, MCP);
  assert.deepEqual(j.authorization_servers, [`${B}/auth/v1`]);
});

test('app session token (no client_id) is refused', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, APP), env());
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /invalid_token/);
});

test('token Supabase rejects is refused', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, tok({ sub: USER, client_id: 'x', forged: true })), env());
  assert.equal(res.status, 401);
});

test('initialize negotiates the protocol version', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }), env());
  const j = await res.json();
  assert.equal(j.result.protocolVersion, '2025-06-18');
  assert.equal(j.result.serverInfo.name, 'gym-pal');
  assert.ok(j.result.capabilities.tools);
});

test('notification gets 202 with no body', async () => {
  const res = await handle(post({ jsonrpc: '2.0', method: 'notifications/initialized' }), env());
  assert.equal(res.status, 202);
});

test('tools/list returns the seven tools without internal fields', async () => {
  const j = await (await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env())).json();
  assert.deepEqual(j.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  assert.equal(j.result.tools.length, 7);
  assert.ok(j.result.tools.every((t) => !('rpc' in t) && t.inputSchema.type === 'object'));
});

test('tools/call forwards the user token to the matching SQL function', async () => {
  const log = [];
  const j = await (await handle(post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_exercise_history', arguments: { exercise: 'Squat (Barbell)' } } }), env(log))).json();
  const out = JSON.parse(j.result.content[0].text);
  assert.equal(out.fn, 'mcp_exercise_history');
  assert.deepEqual(out.args, { p_exercise: 'Squat (Barbell)', p_limit: 10 });
  const rpc = log.find((l) => l.url.includes('/rpc/'));
  assert.equal(new Headers(rpc.init.headers).get('authorization'), `Bearer ${CONNECTOR}`);
  assert.equal(new Headers(rpc.init.headers).get('apikey'), 'pk');
});

test('database errors come back as tool errors', async () => {
  const j = await (await handle(post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_planned_session', arguments: { planned_date: '2030-01-01', name: 'X', exercises: [] } } }), env())).json();
  assert.equal(j.result.isError, true);
  assert.match(j.result.content[0].text, /non-empty/);
});

test('unknown tool and unknown method', async () => {
  const a = await (await handle(post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'drop_tables' } }), env())).json();
  assert.equal(a.error.code, -32602);
  const b = await (await handle(post({ jsonrpc: '2.0', id: 6, method: 'sampling/whatever' }), env())).json();
  assert.equal(b.error.code, -32601);
});

test('GET is 405 once signed in', async () => {
  const res = await handle(new Request(MCP, { headers: { authorization: `Bearer ${CONNECTOR}` } }), env());
  assert.equal(res.status, 405);
});

test('the /mcp address is its own resource with its own metadata', async () => {
  const res = await handle(new Request(`${MCP}/mcp`, { method: 'POST', body: '{}' }), env());
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), new RegExp(`resource_metadata="${MCP}/mcp/.well-known/oauth-protected-resource"`));
  const j = await (await handle(new Request(`${B}/gym-pal-mcp/mcp/.well-known/oauth-protected-resource`), env())).json();
  assert.equal(j.resource, `${MCP}/mcp`);
  assert.deepEqual(j.authorization_servers, [`${B}/auth/v1`]);
});

test('paths: Supabase strips /functions/v1 or not; anything else is 404', async () => {
  assert.equal(mcpPath('/gym-pal-mcp'), '');
  assert.equal(mcpPath('/gym-pal-mcp/'), '');
  assert.equal(mcpPath('/functions/v1/gym-pal-mcp/mcp'), '/mcp');
  assert.equal(mcpPath('/gym-pal-mcp/mcp/.well-known/oauth-protected-resource'), '/mcp');
  assert.equal(mcpPath('/gym-pal-mcp/other'), null);
  const res = await handle(new Request(`${MCP}/other`), env());
  assert.equal(res.status, 404);
});
