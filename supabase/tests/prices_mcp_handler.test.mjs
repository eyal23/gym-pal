// Tests for the supermarket-prices connector's HTTP/MCP layer with Supabase faked out.
// Run: node --experimental-strip-types --test supabase/tests/prices_mcp_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, mcpPath, TOOLS } from '../functions/prices-mcp/handler.ts';

const B = 'https://ref.supabase.co';
const MCP = `${B}/functions/v1/prices-mcp`;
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
      return auth === `Bearer ${CONNECTOR}` || auth === `Bearer ${APP}` ? Response.json({ id: USER }) : Response.json({}, { status: 401 });
    }
    if (url.includes('/rest/v1/rpc/')) return Response.json({ fn: url.split('/rpc/')[1], args: JSON.parse(init.body) });
    return new Response('not found', { status: 404 });
  };
}
const env = (log) => ({ supabaseUrl: B, apiKey: 'pk', fetch: fakeSupabase(log) });
const post = (body, token = CONNECTOR, url = MCP) =>
  new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const call = async (name, args, token) => {
  const res = await handle(post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, token), env());
  return { res, body: await res.json() };
};

test('no token: 401 pointing at this server\'s protected resource metadata', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null), env());
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), new RegExp(`resource_metadata="${MCP}/.well-known/oauth-protected-resource"`));
});

test('metadata names Supabase Auth as the authorization server, for both addresses', async () => {
  for (const path of ['', '/mcp']) {
    const res = await handle(new Request(`${MCP}${path}/.well-known/oauth-protected-resource`), env());
    const body = await res.json();
    assert.equal(body.resource, `${MCP}${path}`);
    assert.deepEqual(body.authorization_servers, [`${B}/auth/v1`]);
    assert.equal(body.resource_name, 'Supermarket prices');
  }
  assert.equal(mcpPath('/functions/v1/prices-mcp/mcp'), '/mcp');
  assert.equal(mcpPath('/functions/v1/gym-pal-mcp'), null);
});

test('app session tokens (no client_id) are refused', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, APP), env());
  assert.equal(res.status, 401);
});

test('initialize and tools/list', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), env());
  const body = await res.json();
  assert.equal(body.result.serverInfo.name, 'supermarket-prices');
  assert.equal(body.result.protocolVersion, '2025-06-18');
  const list = await (await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env())).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['prices_status', 'list_stores', 'search_products', 'get_item_prices', 'compare_basket', 'get_grocery_list']);
  for (const t of list.result.tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
});

test('each tool calls its SQL function with the right arguments and the caller\'s token', async () => {
  const log = [];
  const e = { ...env(), fetch: fakeSupabase(log) };
  const cases = [
    ['prices_status', {}, 'prices_status', {}],
    ['list_stores', { city: 'תל אביב' }, 'prices_stores', { p_query: null, p_city: 'תל אביב', p_tracked_only: true }],
    ['search_products', { query: 'חלב 3%' }, 'prices_search', { p_query: 'חלב 3%', p_stores: null, p_limit: 15 }],
    ['get_item_prices', { item_code: '7290000042435', stores: ['shufersal-322'] }, 'prices_item', { p_item_code: '7290000042435', p_stores: ['shufersal-322'] }],
    ['compare_basket', { items: [{ item_code: '1', quantity: 2 }] }, 'prices_basket', { p_items: [{ item_code: '1', quantity: 2 }], p_stores: null }],
    ['get_grocery_list', {}, 'prices_grocery_list', {}],
  ];
  for (const [name, args, fn, expected] of cases) {
    const res = await handle(post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }), e);
    const out = JSON.parse((await res.json()).result.content[0].text);
    assert.equal(out.fn, fn);
    assert.deepEqual(out.args, expected);
    assert.equal(new Headers(log.at(-1).init.headers).get('authorization'), `Bearer ${CONNECTOR}`);
  }
  assert.equal(TOOLS.length, cases.length);
});

test('unknown tool is a JSON-RPC error', async () => {
  const { body } = await call('drop_everything', {});
  assert.equal(body.error.code, -32602);
});
