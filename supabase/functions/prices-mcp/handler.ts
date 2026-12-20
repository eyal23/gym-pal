// Supermarket prices connector: a remote MCP server (Streamable HTTP, stateless, JSON responses).
//
// Looks up the prices that large Israeli chains must publish under the Food Law (sec. 30), loaded
// into the `prices` schema by scripts/prices/load.py.
//
// No sign-in (the owner's choice): the data is public, so anyone with the URL can use it. In return,
// every tool is read-only and reads public price data only (no per-user data at all), each tool call
// is counted by prices_rate_check (per caller per minute, and for everyone per day), and requests
// and arguments are size-capped. The SQL functions (supabase/migrations/*_prices_open_connector.sql)
// can only be called with the service role, so the Data API's public key can't reach them directly.

export interface Env {
  supabaseUrl: string; // https://<ref>.supabase.co
  serviceKey: string; // service role / secret key (never leaves this function)
  fetch?: typeof fetch;
  perMinute?: number; // tool calls per caller per minute
  perDay?: number; // tool calls for everyone per day
}

const MAX_BODY = 64 * 1024;

const SERVER_NAME = 'supermarket-prices';
const SERVER_VERSION = '1.0.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const FUNCTION_NAME = 'prices-mcp';

const INSTRUCTIONS = `Israeli supermarket prices from the files chains must publish by law (prices in ILS, VAT included).
Coverage: Shufersal stores in Tel Aviv (prices_status says what is loaded and how fresh). Other chains are not loaded yet.
Product names are in Hebrew, so search in Hebrew (e.g. "חלב 3%", "קוטג'", "במבה") or by barcode.
Typical flow: search_products for each item, pick the right item_code, then compare_basket with those codes,
or get_item_prices for one item's price at every store with its current deals.
Store keys look like "shufersal-322"; list_stores finds them. Deals are often for club members or need a coupon: say so when you quote them.
Items sold by weight are priced per kg. Calls are rate-limited; if a call says so, wait a minute.`;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
  rpc: string;
  args: (input: Record<string, any>) => Record<string, unknown>;
}

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const storesProp = {
  type: 'array',
  items: { type: 'string' },
  maxItems: 50,
  description: 'Limit to these store keys (e.g. ["shufersal-322"]). Leave out for every loaded store.',
};

export const TOOLS: Tool[] = [
  {
    name: 'prices_status',
    title: 'Price data status',
    description: 'Which chains and stores have prices loaded, when they were last refreshed, and which chains are not covered.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: RO,
    rpc: 'prices_status',
    args: () => ({}),
  },
  {
    name: 'list_stores',
    title: 'List stores',
    description:
      'Stores with their keys, chain format (Sheli, Express, Deal...), address and city. By default only stores whose prices are loaded; set tracked_only false to see every store in the chain files.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to match in the store name, address, chain or format (Hebrew), e.g. "אבן גבירול".' },
        city: { type: 'string', description: 'City name in Hebrew (e.g. "תל אביב") or CBS code (5000).' },
        tracked_only: { type: 'boolean', description: 'Default true.' },
      },
      additionalProperties: false,
    },
    annotations: RO,
    rpc: 'prices_stores',
    args: (i) => ({ p_query: i.query ?? null, p_city: i.city ?? null, p_tracked_only: i.tracked_only ?? true }),
  },
  {
    name: 'search_products',
    title: 'Search products',
    description:
      'Find products by Hebrew name words, brand or barcode. Each result has item_code, size, cheapest stores, min/max price across loaded stores and how many stores have a deal on it. All words must appear in the name.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, description: 'Hebrew words (e.g. "טונה בשמן", "חלב 3% 1 ליטר") or a barcode.' },
        stores: storesProp,
        limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Default 15.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: RO,
    rpc: 'prices_search',
    args: (i) => ({ p_query: i.query, p_stores: i.stores ?? null, p_limit: i.limit ?? 15 }),
  },
  {
    name: 'get_item_prices',
    title: 'Item prices and deals',
    description:
      "One item's price at every loaded store (cheapest first), with unit price and the deals running there (multi-buy, club-only, coupon). Barcodes are shared across chains.",
    inputSchema: {
      type: 'object',
      properties: { item_code: { type: 'string', description: 'item_code from search_products.' }, stores: storesProp },
      required: ['item_code'],
      additionalProperties: false,
    },
    annotations: RO,
    rpc: 'prices_item',
    args: (i) => ({ p_item_code: i.item_code, p_stores: i.stores ?? null }),
  },
  {
    name: 'compare_basket',
    title: 'Compare a basket',
    description:
      'Price a shopping list at each loaded store: total at regular shelf price, which items each store lacks, and how many are on a deal there, plus the cheapest store for each item. Returns the 10 best stores (most items found, then cheapest).',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: {
            type: 'object',
            properties: {
              item_code: { type: 'string' },
              quantity: { type: 'number', exclusiveMinimum: 0, description: 'Units, or kg for items sold by weight. Default 1.' },
            },
            required: ['item_code'],
            additionalProperties: false,
          },
        },
        stores: storesProp,
      },
      required: ['items'],
      additionalProperties: false,
    },
    annotations: RO,
    rpc: 'prices_basket',
    args: (i) => ({ p_items: i.items, p_stores: i.stores ?? null }),
  },
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, apikey, x-client-info',
  'Access-Control-Expose-Headers': 'www-authenticate, mcp-session-id',
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...headers } });
}

// The server answers at .../prices-mcp and .../prices-mcp/mcp (the one in the setup guide).
const PATHS = ['', '/mcp'];

/** Which of PATHS this request is for (null for anything else). */
export function mcpPath(pathname: string): string | null {
  const after = pathname.replace(/\/+$/, '').split(`/${FUNCTION_NAME}`)[1];
  if (after === undefined) return null;
  return PATHS.includes(after) ? after : null;
}

function headers(env: Env): Record<string, string> {
  const h: Record<string, string> = { apikey: env.serviceKey, 'Content-Type': 'application/json' };
  if (env.serviceKey.startsWith('ey')) h.Authorization = `Bearer ${env.serviceKey}`; // legacy service_role JWT
  return h;
}

async function callRpc(env: Env, fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; data: unknown }> {
  const f = env.fetch ?? fetch;
  const res = await f(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: headers(env),
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { ok: res.ok, data };
}

/** A short hash of the caller's address, so the limiter never stores the address itself. */
export async function callerKey(req: Request): Promise<string> {
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown').split(',')[0].trim();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`prices-mcp:${ip}`));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };

function rpcResult(id: RpcRequest['id'], result: unknown) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id: RpcRequest['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function handleMessage(env: Env, caller: string, msg: RpcRequest): Promise<unknown | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, 'Invalid request');
  const isNotification = msg.id === undefined;

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: 'Supermarket prices', version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
      });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
      const input = (msg.params?.arguments ?? {}) as Record<string, any>;
      const gate = await callRpc(env, 'prices_rate_check', { p_client: caller, p_per_minute: env.perMinute ?? 30, p_per_day: env.perDay ?? 3000 });
      const g = gate.data as { ok?: boolean; reason?: string };
      if (!gate.ok || !g?.ok) {
        const text = g?.reason === 'daily'
          ? 'The daily limit for this connector is used up. Try again tomorrow.'
          : gate.ok ? 'Too many calls in the last minute. Wait a minute and try again.' : 'The price service is busy. Try again shortly.';
        return rpcResult(msg.id, { content: [{ type: 'text', text }], isError: true });
      }
      const { ok, data } = await callRpc(env, tool.rpc, tool.args(input));
      if (!ok) {
        const message = (data as { message?: string })?.message ?? (typeof data === 'string' ? data : 'Request failed');
        return rpcResult(msg.id, { content: [{ type: 'text', text: message }], isError: true });
      }
      const isErr = !!(data && typeof data === 'object' && !Array.isArray(data) && 'error' in (data as object));
      return rpcResult(msg.id, {
        content: [{ type: 'text', text: JSON.stringify(data) }],
        ...(isErr ? { isError: true } : {}),
      });
    }
    case 'resources/list':
      return rpcResult(msg.id, { resources: [] });
    case 'prompts/list':
      return rpcResult(msg.id, { prompts: [] });
    default:
      if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = mcpPath(url.pathname);
  if (path === null) return json({ error: 'Not found' }, 404);
  if (req.method === 'GET') return json({ error: 'This server does not offer an SSE stream; use POST.' }, 405, { Allow: 'POST' });
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json(rpcError(null, -32600, 'Request too large'), 413);
  const caller = await callerKey(req);

  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(rpcError(null, -32600, 'Request too large'), 413);
    body = JSON.parse(text);
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }

  if (Array.isArray(body)) {
    if (body.length > 10) return json(rpcError(null, -32600, 'Too many messages in one batch'), 400);
    const out = (await Promise.all(body.map((m) => handleMessage(env, caller, m)))).filter((r) => r !== null);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await handleMessage(env, caller, body as RpcRequest);
  return out === null ? new Response(null, { status: 202, headers: CORS }) : json(out);
}
