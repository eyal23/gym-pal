// Tests for the nutrition connector's HTTP/MCP layer with Supabase faked out.
// Run: node --experimental-strip-types --test supabase/tests/nutrition_mcp_handler.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle, mcpPath, TOOLS } from '../functions/nutrition-mcp/handler.ts';

const B = 'https://ref.supabase.co';
const MCP = `${B}/functions/v1/nutrition-mcp`;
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
    if (url.startsWith('https://world.openfoodfacts.org/')) {
      if (url.includes('/7290000000000.json')) return new Response('{}', { status: 404 });
      return Response.json({ status: 1, product: { product_name: 'Milk 3%', brands: 'Tnuva,Other', quantity: '1 l', serving_size: '250 ml', serving_quantity: 250,
        nutriments: { 'energy-kcal_100g': 60, proteins_100g: 3.3, carbohydrates_100g: 4.7, fat_100g: 3 } } });
    }
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      const body = JSON.parse(init.body);
      if (fn === 'mcp_nutrition_food_by_barcode') return Response.json(body.p_code === '7291111111111' ? { id: 'f1', name: 'My yogurt', kcal: 95 } : null);
      if (fn === 'mcp_nutrition_log' && body.p_items.some((i) => i.kcal === undefined && !i.saved_food))
        return Response.json({ message: 'Item "x" needs kcal (or a saved_food).' }, { status: 400 });
      return Response.json({ fn, args: body });
    }
    return new Response('not found', { status: 404 });
  };
}
const env = (log) => ({ supabaseUrl: B, apiKey: 'pk', fetch: fakeSupabase(log) });
const post = (body, token = CONNECTOR) =>
  new Request(MCP, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const call = async (name, args, log) =>
  (await (await handle(post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }), env(log))).json()).result;

test('no token: 401 pointing at the protected resource metadata', async () => {
  const res = await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null), env());
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), new RegExp(`resource_metadata="${MCP}/.well-known/oauth-protected-resource"`));
});

test('metadata names the Supabase Auth issuer and this resource', async () => {
  const j = await (await handle(new Request(`${B}/nutrition-mcp/mcp/.well-known/oauth-protected-resource`), env())).json();
  assert.equal(j.resource, `${MCP}/mcp`);
  assert.deepEqual(j.authorization_servers, [`${B}/auth/v1`]);
  assert.equal(j.resource_name, 'Nutrition');
});

test('app session token (no client_id) and forged tokens are refused', async () => {
  assert.equal((await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, APP), env())).status, 401);
  assert.equal((await handle(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, tok({ sub: USER, client_id: 'x', f: 1 })), env())).status, 401);
});

test('initialize and tools/list', async () => {
  const i = await (await handle(post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), env())).json();
  assert.equal(i.result.serverInfo.name, 'nutrition');
  assert.match(i.result.instructions, /log_food/);
  const j = await (await handle(post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env())).json();
  assert.deepEqual(j.result.tools.map((t) => t.name), [
    'log_food', 'get_day', 'get_summary', 'update_entry', 'delete_entry', 'find_entries',
    'list_saved_foods', 'save_food', 'delete_saved_food', 'get_targets', 'set_targets', 'lookup_barcode', 'log_weight', 'get_weights', 'delete_weight']);
  assert.ok(j.result.tools.every((t) => !('rpc' in t) && t.inputSchema.type === 'object'));
});

test('each tool maps to its SQL function with the user token', async () => {
  const log = [];
  const items = [{ name: 'Chicken breast', quantity: 150, unit: 'g', kcal: 248, protein_g: 46.5 }];
  let out = JSON.parse((await call('log_food', { items }, log)).content[0].text);
  assert.equal(out.fn, 'mcp_nutrition_log');
  assert.deepEqual(out.args, { p_items: items });
  assert.equal(new Headers(log.find((l) => l.url.includes('/rpc/')).init.headers).get('authorization'), `Bearer ${CONNECTOR}`);
  out = JSON.parse((await call('get_day', {})).content[0].text);
  assert.deepEqual(out, { fn: 'mcp_nutrition_day', args: { p_date: null } });
  out = JSON.parse((await call('get_summary', { from: '2026-12-01' })).content[0].text);
  assert.deepEqual(out.args, { p_from: '2026-12-01', p_to: null });
  out = JSON.parse((await call('update_entry', { id: 'a', changes: { kcal: 1 } })).content[0].text);
  assert.deepEqual(out.args, { p_id: 'a', p_changes: { kcal: 1 } });
  out = JSON.parse((await call('find_entries', { search: 'shake' })).content[0].text);
  assert.deepEqual(out.args, { p_search: 'shake', p_limit: 20 });
  out = JSON.parse((await call('set_targets', { kcal: 2000 })).content[0].text);
  assert.deepEqual(out, { fn: 'mcp_nutrition_set_targets', args: { p_target: { kcal: 2000 } } });
});

test('database errors come back as tool errors', async () => {
  const r = await call('log_food', { items: [{ name: 'x' }] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /needs kcal/);
});

test('paths', () => {
  assert.equal(mcpPath('/nutrition-mcp'), '');
  assert.equal(mcpPath('/functions/v1/nutrition-mcp/mcp'), '/mcp');
  assert.equal(mcpPath('/gym-pal-mcp/mcp'), null);
});

test('weight tools', async () => {
  let out = JSON.parse((await call('log_weight', { weight_kg: 82.4 })).content[0].text);
  assert.deepEqual(out, { fn: 'mcp_nutrition_log_weight', args: { p_kg: 82.4, p_date: null } });
  out = JSON.parse((await call('get_weights', {})).content[0].text);
  assert.deepEqual(out, { fn: 'mcp_nutrition_weights', args: { p_from: null, p_to: null } });
  out = JSON.parse((await call('delete_weight', { date: '2026-12-24' })).content[0].text);
  assert.deepEqual(out.args, { p_date: '2026-12-24' });
});

test('lookup_barcode: saved food first, then Open Food Facts, with a generic User-Agent', async () => {
  let out = JSON.parse((await call('lookup_barcode', { barcode: '7291111111111' })).content[0].text);
  assert.deepEqual(out, { source: 'saved_food', food: { id: 'f1', name: 'My yogurt', kcal: 95 } });
  const log = [];
  out = JSON.parse((await call('lookup_barcode', { barcode: '7290004131074' }, log)).content[0].text);
  assert.equal(out.source, 'open_food_facts');
  assert.equal(out.brand, 'Tnuva');
  assert.equal(out.per, '100 ml');
  assert.deepEqual([out.kcal, out.protein_g, out.carbs_g, out.fat_g, out.serving_quantity], [60, 3.3, 4.7, 3, 250]);
  const off = log.find((l) => l.url.includes('openfoodfacts'));
  assert.match(new Headers(off.init.headers).get('user-agent'), /^NutritionConnector/);
  assert.equal(new Headers(off.init.headers).get('authorization'), null);
  out = JSON.parse((await call('lookup_barcode', { barcode: '7290000000000' })).content[0].text);
  assert.equal(out.found, false);
  const bad = await call('lookup_barcode', { barcode: 'abc' });
  assert.equal(bad.isError, true);
});
