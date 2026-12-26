// Nutrition connector: a remote MCP server (Streamable HTTP, stateless, JSON responses).
//
// Same sign-in as the Gym Pal connector (gym-pal-mcp): Supabase Auth's OAuth 2.1 server, so a
// person signs in with their Gym Pal account. Each request carries that person's own token; we check
// it with Supabase Auth, require it to be a connector (OAuth) token, and pass it to the database,
// where row level security keeps each person inside their own rows. No service-role key is used.
//
// Every tool calls one SQL function (supabase/migrations/*_nutrition_connector.sql).

export interface Env {
  supabaseUrl: string; // https://<ref>.supabase.co
  apiKey: string; // publishable / anon key (safe: RLS protects everything)
  fetch?: typeof fetch;
}

const SERVER_NAME = 'nutrition';
const SERVER_VERSION = '1.0.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const FUNCTION_NAME = 'nutrition-mcp';
const RESOURCE_NAME = 'Nutrition';

const INSTRUCTIONS = `Nutrition is the signed-in person's own food log. Energy is kcal, macros are grams.
Dates are the person's own days (YYYY-MM-DD, their time zone); "today" is the default.
To log food: work out each item's kcal, protein, carbs and fat (look up branded products when you can),
then call log_food with every item at once. For things they eat often, check list_saved_foods first and
log by saved_food + servings; offer to save a new recurring food with save_food.
"Same as yesterday" or a repeated item: use find_entries to reuse the macros they logged before.
After logging, tell them what's left for the day from the returned totals. To fix a mistake use
update_entry; to remove one use delete_entry (ids come from get_day or find_entries).
For "how am I doing", use get_day for one day and get_summary for a week or longer.
Body weight: log_weight and get_weights (shared with Gym Pal); judge the trend by the 7-day average.
Packaged products: lookup_barcode with the digits under the barcode (also readable from a photo).
Photos of food: estimate the items yourself from the photo, then log_food them with notes "from photo".`;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
  rpc: string;
  args: (input: Record<string, any>) => Record<string, unknown>;
  /** Tools that do more than one SQL call run here instead (rpc is then only a label). */
  run?: (env: Env, token: string, input: Record<string, any>) => Promise<{ ok: boolean; data: unknown }>;
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const date = { type: 'string', format: 'date', description: 'YYYY-MM-DD in the person\'s time zone. Default today.' };
const macros = {
  kcal: { type: 'number', minimum: 0, description: 'Energy in kcal for the whole amount eaten.' },
  protein_g: { type: 'number', minimum: 0 },
  carbs_g: { type: 'number', minimum: 0 },
  fat_g: { type: 'number', minimum: 0 },
};

const itemSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Short name, e.g. "Chicken breast" or "Protein shake". Optional with saved_food.' },
    quantity: { type: 'number', minimum: 0, description: 'Amount eaten, e.g. 150.' },
    unit: { type: 'string', description: 'g, ml, piece, slice, tbsp, tsp, cup, serving, portion.' },
    ...macros,
    saved_food: { type: 'string', description: 'Name, barcode or id of a saved food. Its macros × servings are used unless you pass kcal etc.' },
    servings: { type: 'number', minimum: 0, description: 'With saved_food: how many servings (default 1).' },
    date,
    time: { type: 'string', description: 'Local time HH:MM, if known.' },
    meal: { type: 'string', enum: MEALS, description: 'Default: from the time (before 11 breakfast, before 16 lunch, before 22 dinner, else snack).' },
    notes: { type: 'string', description: 'Optional, e.g. "estimate from photo".' },
  },
  additionalProperties: false,
};

export const TOOLS: Tool[] = [
  {
    name: 'log_food',
    title: 'Log food',
    description:
      "Add one or more items to the food log (up to 40). Each item needs kcal (plus protein/carbs/fat when known), or a saved_food. Returns what was logged and each affected day's totals, target and what's left.",
    inputSchema: {
      type: 'object',
      properties: { items: { type: 'array', minItems: 1, maxItems: 40, items: itemSchema } },
      required: ['items'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    rpc: 'mcp_nutrition_log',
    args: (i) => ({ p_items: i.items }),
  },
  {
    name: 'get_day',
    title: 'Get a day',
    description: "Every entry of one day by meal (with ids), the day's totals, the target that applies and what's left.",
    inputSchema: { type: 'object', properties: { date }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_day',
    args: (i) => ({ p_date: i.date ?? null }),
  },
  {
    name: 'get_summary',
    title: 'Get summary',
    description:
      'Daily totals for a date range (default the last 7 days ending today), with averages over the logged days, the average target, days over the kcal target and days the protein target was met. Up to one year.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', format: 'date', description: 'First day, YYYY-MM-DD. Default: 6 days before to.' },
        to: { type: 'string', format: 'date', description: 'Last day, YYYY-MM-DD. Default today.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_summary',
    args: (i) => ({ p_from: i.from ?? null, p_to: i.to ?? null }),
  },
  {
    name: 'update_entry',
    title: 'Update entry',
    description: 'Change fields of one logged entry (id from get_day or find_entries). Only the fields you pass change; null clears an optional field.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        changes: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            quantity: { type: ['number', 'null'] },
            unit: { type: ['string', 'null'] },
            kcal: { type: 'number', minimum: 0 },
            protein_g: { type: ['number', 'null'] },
            carbs_g: { type: ['number', 'null'] },
            fat_g: { type: ['number', 'null'] },
            date,
            time: { type: ['string', 'null'], description: 'HH:MM' },
            meal: { type: 'string', enum: MEALS },
            notes: { type: ['string', 'null'] },
          },
          additionalProperties: false,
        },
      },
      required: ['id', 'changes'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_update_entry',
    args: (i) => ({ p_id: i.id, p_changes: i.changes }),
  },
  {
    name: 'delete_entry',
    title: 'Delete entry',
    description: 'Remove one logged entry (id from get_day or find_entries).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_delete_entry',
    args: (i) => ({ p_id: i.id }),
  },
  {
    name: 'find_entries',
    title: 'Find past entries',
    description: 'Past entries whose name contains the text, newest first, with their macros. Use it to reuse what was logged before.',
    inputSchema: {
      type: 'object',
      properties: { search: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 20.' } },
      required: ['search'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_find_entries',
    args: (i) => ({ p_search: i.search, p_limit: i.limit ?? 20 }),
  },
  {
    name: 'list_saved_foods',
    title: 'List saved foods',
    description: "The person's saved foods and recipes, with macros per serving. Optional name filter.",
    inputSchema: { type: 'object', properties: { search: { type: 'string' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_list_foods',
    args: (i) => ({ p_search: i.search ?? null }),
  },
  {
    name: 'save_food',
    title: 'Save food',
    description: 'Save a food or recipe with macros per serving, or update the saved food with the same barcode or name. Ask before saving one they did not ask for.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        serving_quantity: { type: 'number', minimum: 0, description: 'Size of one serving, e.g. 100 (with serving_unit g), or 1 (piece).' },
        serving_unit: { type: 'string' },
        ...macros,
        notes: { type: 'string', description: 'e.g. the recipe.' },
        barcode: { type: 'string', pattern: '^[0-9]{6,14}$', description: 'For packaged products: the next lookup_barcode or app scan finds this food.' },
      },
      required: ['name', 'kcal'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_save_food',
    args: (i) => ({ p_food: i }),
  },
  {
    name: 'delete_saved_food',
    title: 'Delete saved food',
    description: 'Remove a saved food (by name or id). Past log entries stay.',
    inputSchema: { type: 'object', properties: { food: { type: 'string' } }, required: ['food'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_delete_food',
    args: (i) => ({ p_food: i.food }),
  },
  {
    name: 'get_targets',
    title: 'Get targets',
    description: "Today's daily targets and the history of targets (each applies from its date until the next).",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_targets',
    args: () => ({}),
  },
  {
    name: 'set_targets',
    title: 'Set targets',
    description: 'Set daily targets from a date on (default today). Earlier days keep their old targets. Only when the person asks.',
    inputSchema: {
      type: 'object',
      properties: { starts_on: date, ...macros, notes: { type: 'string' } },
      required: ['kcal'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_set_targets',
    args: (i) => ({ p_target: i }),
  },
  {
    name: 'lookup_barcode',
    title: 'Look up barcode',
    description:
      "A packaged product by its barcode (EAN/UPC digits): the person's saved food with that barcode if there is one, otherwise Open Food Facts (macros per 100 g or ml, plus serving size when known). Scale to the amount eaten, then log_food. Offer save_food with the barcode for products they buy again.",
    inputSchema: {
      type: 'object',
      properties: { barcode: { type: 'string', pattern: '^[0-9]{6,14}$' } },
      required: ['barcode'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    rpc: 'mcp_nutrition_food_by_barcode',
    args: (i) => ({ p_code: i.barcode }),
    run: lookupBarcode,
  },
  {
    name: 'log_weight',
    title: 'Log weight',
    description: "Log body weight in kg for a day (default today); replaces that day's weigh-in. Shared with the Gym Pal app. Returns the last 4 weeks with 7-day averages.",
    inputSchema: {
      type: 'object',
      properties: { weight_kg: { type: 'number', minimum: 25, maximum: 350 }, date },
      required: ['weight_kg'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_log_weight',
    args: (i) => ({ p_kg: i.weight_kg, p_date: i.date ?? null }),
  },
  {
    name: 'get_weights',
    title: 'Get weights',
    description: 'Weigh-ins for a date range (default the last 28 days), each with its 7-day average, the latest one and the change in the 7-day average over the range.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', format: 'date', description: 'Default: 27 days before to.' },
        to: { type: 'string', format: 'date', description: 'Default today.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_weights',
    args: (i) => ({ p_from: i.from ?? null, p_to: i.to ?? null }),
  },
  {
    name: 'delete_weight',
    title: 'Delete weight',
    description: "Remove the weigh-in logged on a day.",
    inputSchema: { type: 'object', properties: { date: { ...date, description: 'YYYY-MM-DD.' } }, required: ['date'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_nutrition_delete_weight',
    args: (i) => ({ p_date: i.date }),
  },
];

// ---------------------------------------------------------------------------
// Barcode lookup: saved foods first, then Open Food Facts (public, free, no key).
// ---------------------------------------------------------------------------
const OFF_FIELDS = 'code,product_name,product_name_he,product_name_en,brands,nutriments,serving_size,serving_quantity,quantity';
const round1 = (v: unknown) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 10) / 10);

export function normalizeOFF(product: any, code: string) {
  if (!product) return null;
  const nu = product.nutriments ?? {};
  let kcal = round1(nu['energy-kcal_100g']);
  if (kcal === null && nu['energy-kj_100g'] !== undefined) kcal = round1(Number(nu['energy-kj_100g']) / 4.184);
  if (kcal === null) return null;
  const liquid = /\bml\b|\bl\b|liter|litre/i.test(`${product.quantity ?? ''} ${product.serving_size ?? ''}`) && !/\bg\b/i.test(product.quantity ?? '');
  return {
    source: 'open_food_facts',
    barcode: code,
    name: product.product_name || product.product_name_en || product.product_name_he || null,
    name_he: product.product_name_he || null,
    brand: product.brands?.split(',')[0]?.trim() || null,
    per: liquid ? '100 ml' : '100 g',
    kcal,
    protein_g: round1(nu.proteins_100g),
    carbs_g: round1(nu.carbohydrates_100g),
    fat_g: round1(nu.fat_100g),
    serving_size: product.serving_size || null,
    serving_quantity: round1(product.serving_quantity),
  };
}

async function lookupBarcode(env: Env, token: string, input: Record<string, any>): Promise<{ ok: boolean; data: unknown }> {
  const code = String(input.barcode ?? '').trim();
  if (!/^[0-9]{6,14}$/.test(code)) return { ok: true, data: { error: 'A barcode is 6 to 14 digits' } };
  const saved = await callRpc(env, token, 'mcp_nutrition_food_by_barcode', { p_code: code });
  if (!saved.ok) return saved;
  if (saved.data) return { ok: true, data: { source: 'saved_food', food: saved.data } };
  const f = env.fetch ?? fetch;
  try {
    const res = await f(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${OFF_FIELDS}`, {
      headers: { 'User-Agent': 'NutritionConnector/1.0 (personal food log)' },
    });
    if (res.status === 404) return { ok: true, data: { found: false, barcode: code, note: 'Not on Open Food Facts; ask for the label or a photo of it.' } };
    if (!res.ok) return { ok: true, data: { error: `Open Food Facts answered ${res.status}; try again later or use the label.` } };
    const j = await res.json();
    const p = normalizeOFF(j.product, code);
    return { ok: true, data: p ?? { found: false, barcode: code, note: 'On Open Food Facts without calories; use the label.' } };
  } catch {
    return { ok: true, data: { error: 'Could not reach Open Food Facts; use the label.' } };
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, apikey, x-client-info',
  'Access-Control-Expose-Headers': 'www-authenticate, mcp-session-id',
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...headers } });
}

// The server answers at two addresses: .../nutrition-mcp and .../nutrition-mcp/mcp (the one in the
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
  if (!claims.client_id) return { ok: false, reason: 'Sign in through the Nutrition connector' };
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
        serverInfo: { name: SERVER_NAME, title: RESOURCE_NAME, version: SERVER_VERSION },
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
      const { ok, data } = tool.run ? await tool.run(env, token, input) : await callRpc(env, token, tool.rpc, tool.args(input));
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
      resource_name: RESOURCE_NAME,
      resource_documentation: 'https://github.com/eyal23/gym-pal/blob/main/docs/nutrition.md',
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
