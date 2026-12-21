// Tests for the supermarket-prices connector's HTTP/MCP layer with Supabase faked out.
// Run: node --experimental-strip-types --test supabase/tests/prices_mcp_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, mcpPath, TOOLS } from '../functions/prices-mcp/handler.ts';

const B = 'https://ref.supabase.co';
const MCP = `${B}/functions/v1/prices-mcp/mcp`;

function fakeSupabase(log = [], gate = { ok: true }) {
  return async (url, init = {}) => {
    log.push({ url, init });
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      if (fn === 'prices_rate_check') return Response.json(gate);
      return Response.json({ fn, args: JSON.parse(init.body) });
    }
    return new Response('not found', { status: 404 });
  };
}
const env = (log = [], gate) => ({ supabaseUrl: B, serviceKey: 'sb_secret_x', fetch: fakeSupabase(log, gate) });
const post = (body, headers = {}) =>
  new Request(MCP, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const callTool = (name, args) => ({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });

test('works without any sign-in; no OAuth metadata is offered', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), env());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.serverInfo.name, 'supermarket-prices');
  const meta = await handle(new Request(`${MCP}/.well-known/oauth-protected-resource`), env());
  assert.equal(meta.status, 404);
  assert.equal(mcpPath('/functions/v1/prices-mcp'), '');
  assert.equal(mcpPath('/functions/v1/gym-pal-mcp/mcp'), null);
});

test('tools are read-only price tools; no grocery list or other personal data', async () => {
  const list = await (await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env())).json();
  assert.deepEqual(list.result.tools.map((t) => t.name), ['prices_status', 'list_stores', 'search_products', 'get_item_prices', 'compare_basket']);
  for (const t of list.result.tools) assert.equal(t.annotations.readOnlyHint, true, t.name);
});

test('each tool checks the limiter, then calls its SQL function with the service key', async () => {
  const cases = [
    ['prices_status', {}, 'prices_status', {}],
    ['list_stores', { city: 'תל אביב' }, 'prices_stores', { p_query: null, p_city: 'תל אביב', p_tracked_only: true }],
    ['search_products', { query: 'חלב 3%' }, 'prices_search', { p_query: 'חלב 3%', p_stores: null, p_limit: 15 }],
    ['get_item_prices', { item_code: '7290000042435', stores: ['shufersal-322'] }, 'prices_item', { p_item_code: '7290000042435', p_stores: ['shufersal-322'] }],
    ['compare_basket', { items: [{ item_code: '1', quantity: 2 }] }, 'prices_basket', { p_items: [{ item_code: '1', quantity: 2 }], p_stores: null }],
  ];
  for (const [name, args, fn, expected] of cases) {
    const log = [];
    const res = await handle(post(callTool(name, args)), env(log));
    const out = JSON.parse((await res.json()).result.content[0].text);
    assert.equal(out.fn, fn);
    assert.deepEqual(out.args, expected);
    assert.equal(log.length, 2);
    assert.match(log[0].url, /rpc\/prices_rate_check$/);
    const gateArgs = JSON.parse(log[0].init.body);
    assert.match(gateArgs.p_client, /^[0-9a-f]{16}$/);
    assert.ok(!log[0].init.body.includes('203.0.113.7'), 'the address itself is never sent');
    assert.equal(log[1].init.headers.apikey, 'sb_secret_x');
  }
  assert.equal(TOOLS.length, cases.length);
});

test('over the limit: the tool is not run and the message says why', async () => {
  for (const [reason, re] of [['minute', /minute/], ['daily', /daily/]]) {
    const log = [];
    const res = await handle(post(callTool('search_products', { query: 'במבה' })), env(log, { ok: false, reason }));
    const body = await res.json();
    assert.equal(body.result.isError, true);
    assert.match(body.result.content[0].text, re);
    assert.equal(log.length, 1);
  }
});

test('size caps: big bodies and big batches are refused before any database call', async () => {
  const log = [];
  const big = JSON.stringify(callTool('search_products', { query: 'x'.repeat(70 * 1024) }));
  assert.equal((await handle(post(big), env(log))).status, 413);
  const batch = Array.from({ length: 11 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' }));
  assert.equal((await handle(post(batch), env(log))).status, 400);
  assert.equal(log.length, 0);
});

test('unknown tool is a JSON-RPC error and is not counted', async () => {
  const log = [];
  const body = await (await handle(post(callTool('drop_everything', {})), env(log))).json();
  assert.equal(body.error.code, -32602);
  assert.equal(log.length, 0);
});
