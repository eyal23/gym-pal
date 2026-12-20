// Supermarket prices connector: a remote MCP server (Streamable HTTP, stateless, JSON responses).
//
// Looks up the prices that large Israeli chains must publish under the Food Law (sec. 30), loaded
// into the `prices` schema by scripts/prices/load.py. Sign-in works exactly like the Gym Pal
// connector (gym-pal-mcp): Supabase Auth's OAuth 2.1 server, with the person's own token checked on
// every request and passed to the database. Every tool calls one SQL function
// (supabase/migrations/*_prices_api.sql); they read public price data only, plus the caller's own
// grocery list. No service-role key is used here.

export interface Env {
  supabaseUrl: string; // https://<ref>.supabase.co
  apiKey: string; // publishable / anon key
  fetch?: typeof fetch;
}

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
Items sold by weight are priced per kg.`;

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
  {
    name: 'get_grocery_list',
    title: 'My grocery list',
    description: "The signed-in person's open grocery list from their pantry (names, quantities, notes), to price with search_products and compare_basket.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: RO,
    rpc: 'prices_grocery_list',
    args: () => ({}),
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

// The server answers at two addresses: .../prices-mcp and .../prices-mcp/mcp (the one in the
// setup guide). Each is its own OAuth resource, so the metadata names the address Claude was given.
const PATHS = ['', '/mcp'];

/** Which of PATHS this request is for (null for anything else). */
export function mcpPath(pathname: string): string | null {
  const after = pathname.replace(/\/+$/, '').split(`/${FUNCTION_NAME}`)[1];
  if (after === undefined) return null;
  const p = after.replace(/\/\.well-known\/oauth-protected-resource$/, '');
  return PATHS.includes(p) ? p : null;
}

export function urls(env: Env, path = '') {
  const base = env.supabaseUrl.replace(/\/$/, '');
  const resource = `${base}/functions/v1/${FUNCTION_NAME}${path}`;
  return { resource, metadata: `${resource}/.well-known/oauth-protected-resource`, issuer: `${base}/auth/v1` };
}

function unauthorized(env: Env, path: string, error?: string, description?: string): Response {
  const { metadata } = urls(env, path);
  let challenge = `Bearer resource_metadata="${metadata}"`;
  if (error) challenge += `, error="${error}"`;
  if (description) challenge += `, error_description="${description}"`;
  return json({ error: error ?? 'unauthorized', error_description: description ?? 'Sign in with your Gym Pal account' }, 401, {
    'WWW-Authenticate': challenge,
  });
}

function decodeClaims(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

/** Checks the token with Supabase Auth. Returns the user id, or null when it isn't a valid connector token. */
async function verify(env: Env, token: string): Promise<{ ok: true; userId: string } | { ok: false; reason: string }> {
  const f = env.fetch ?? fetch;
  const claims = decodeClaims(token);
  if (!claims) return { ok: false, reason: 'Malformed token' };
  if (!claims.client_id) return { ok: false, reason: 'Sign in through the connector' };
  const res = await f(`${env.supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: env.apiKey, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { ok: false, reason: 'Token expired or revoked' };
  const user = (await res.json()) as { id?: string };
  if (!user.id || user.id !== claims.sub) return { ok: false, reason: 'Token does not match a user' };
  return { ok: true, userId: user.id };
}

async function callRpc(env: Env, token: string, fn: string, args: Record<string, unknown>): Promise<{ ok: boolean; data: unknown }> {
  const f = env.fetch ?? fetch;
  const res = await f(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: env.apiKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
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

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };

function rpcResult(id: RpcRequest['id'], result: unknown) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id: RpcRequest['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function handleMessage(env: Env, token: string, msg: RpcRequest): Promise<unknown | null> {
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
      const { ok, data } = await callRpc(env, token, tool.rpc, tool.args(input));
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
  const { resource, issuer } = urls(env, path);

  // Protected resource metadata (RFC 9728): tells Claude which authorization server to use.
  if (url.pathname.endsWith('/.well-known/oauth-protected-resource')) {
    return json({
      resource,
      authorization_servers: [issuer],
      scopes_supported: ['email'],
      bearer_methods_supported: ['header'],
      resource_name: 'Supermarket prices',
      resource_documentation: 'https://github.com/eyal23/gym-pal/blob/main/docs/supermarket-prices.md',
    }, 200, { 'Cache-Control': 'no-store' });
  }

  const auth = req.headers.get('authorization') ?? '';
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
  if (!token) return unauthorized(env, path);
  const v = await verify(env, token);
  if (!v.ok) return unauthorized(env, path, 'invalid_token', v.reason);

  if (req.method === 'GET') return json({ error: 'This server does not offer an SSE stream; use POST.' }, 405, { Allow: 'POST' });
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }

  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleMessage(env, token, m)))).filter((r) => r !== null);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await handleMessage(env, token, body as RpcRequest);
  return out === null ? new Response(null, { status: 202, headers: CORS }) : json(out);
}
