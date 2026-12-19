// Gym Pal connector: a remote MCP server (Streamable HTTP, stateless, JSON responses).
//
// Sign-in: Supabase Auth's OAuth 2.1 server. An unauthenticated request gets a 401 that points
// Claude at this server's protected resource metadata, which names the Supabase Auth issuer.
// Each request then carries the person's own access token. We check it with Supabase Auth, require
// it to be a connector (OAuth) token, and pass it straight to the database, where row level
// security keeps each person inside their own rows. No service-role key is used anywhere.
//
// Every tool calls one SQL function (supabase/migrations/*_claude_connector.sql).

export interface Env {
  supabaseUrl: string; // https://<ref>.supabase.co
  apiKey: string; // publishable / anon key (safe: RLS protects everything)
  fetch?: typeof fetch;
}

const SERVER_NAME = 'gym-pal';
const SERVER_VERSION = '1.0.0';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const FUNCTION_NAME = 'gym-pal-mcp';

const INSTRUCTIONS = `Gym Pal is the signed-in person's own workout logger. Weights are kilograms.
Logged workouts are read-only here: you can read history and records, and add or remove planned sessions.
To plan: call get_training_overview first, check the gym's exercises (list_gyms or list_exercises with gym),
look at get_exercise_history for the main lifts, then create_planned_session with exact exercise names.
Plans show up in the Gym Pal app on its next sync.`;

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

const setSchema = {
  type: 'object',
  properties: {
    set_type: { type: 'string', enum: ['warmup', 'normal', 'drop', 'failure'], description: 'Default normal.' },
    reps_min: { type: 'integer', minimum: 0, description: 'Low end of the rep range.' },
    reps_max: { type: 'integer', minimum: 0, description: 'High end of the rep range (same as reps_min for a fixed number).' },
    weight_kg: { type: 'number', description: 'Target load in kg. For body-weight moves this is the added weight (negative = assisted).' },
    seconds: { type: 'integer', minimum: 0, description: 'For timed exercises (planks, carries).' },
    rpe: { type: 'number', minimum: 1, maximum: 10, description: 'Optional target RPE.' },
  },
  additionalProperties: false,
};

export const TOOLS: Tool[] = [
  {
    name: 'get_training_overview',
    title: 'Training overview',
    description:
      "The person's goal, days per week, preferred workout length in minutes, preferred split and notes for Claude; latest body weight; workouts from the last N days with every exercise's sets; working sets per muscle for the last 4 weeks; their gyms; and upcoming plans. Start here before planning.",
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'integer', minimum: 1, maximum: 120, description: 'How many days of workouts to include (default 28).' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_training_overview',
    args: (i) => ({ p_days: i.days ?? 28 }),
  },
  {
    name: 'get_exercise_history',
    title: 'Exercise history',
    description:
      'Recent sessions (sets like "100kg×5 @8"), personal records and best reps at each load for one exercise. Use it to pick progression targets. Accepts an exact name (any case) or id; otherwise returns close matches.',
    inputSchema: {
      type: 'object',
      properties: {
        exercise: { type: 'string', description: 'Exact exercise name, e.g. "Bench Press (Barbell)", or its id.' },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Sessions to return (default 10).' },
      },
      required: ['exercise'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_exercise_history',
    args: (i) => ({ p_exercise: i.exercise, p_limit: i.limit ?? 10 }),
  },
  {
    name: 'list_exercises',
    title: 'List exercises',
    description:
      'Exercises the person can use (built-in plus their own), most-used first, with how often and when last done. Filter by name, muscle or gym. Use the exact names from here when creating a plan.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Part of the name, e.g. "row".' },
        muscle: {
          type: 'string',
          enum: ['chest', 'upper_back', 'lats', 'lower_back', 'traps', 'front_delts', 'side_delts', 'rear_delts', 'biceps', 'triceps',
            'forearms', 'abs', 'obliques', 'quads', 'hamstrings', 'glutes', 'adductors', 'abductors', 'calves', 'neck', 'full_body', 'cardio'],
        },
        gym: { type: 'string', description: 'Gym name or id: only exercises that gym has.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 80.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_list_exercises',
    args: (i) => ({ p_search: i.search ?? null, p_muscle: i.muscle ?? null, p_gym: i.gym ?? null, p_limit: i.limit ?? 80 }),
  },
  {
    name: 'list_gyms',
    title: 'List gyms',
    description: "The person's gyms and the exercises each one has. Plan only with exercises the chosen gym has.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_list_gyms',
    args: () => ({}),
  },
  {
    name: 'list_planned_sessions',
    title: 'List planned sessions',
    description: 'Planned sessions from a date on (default today), with exercises and target sets. By default only plans not started yet.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', format: 'date', description: 'YYYY-MM-DD, default today.' },
        include_finished: { type: 'boolean', description: 'Also include started, done and skipped plans.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    rpc: 'mcp_list_planned_sessions',
    args: (i) => ({ p_from: i.from ?? null, p_include_finished: i.include_finished ?? false }),
  },
  {
    name: 'create_planned_session',
    title: 'Create planned session',
    description:
      'Add one planned session to the Gym Pal app (it appears on the Today tab after the next sync). Use exact exercise names from list_exercises. Each set has a rep range in kg terms, a set type (warmup, normal, drop, failure) and an optional RPE. Pass gym to have the server refuse exercises that gym lacks. Everything is written together or not at all.',
    inputSchema: {
      type: 'object',
      properties: {
        planned_date: { type: 'string', format: 'date', description: 'YYYY-MM-DD in the person\'s time zone.' },
        name: { type: 'string', description: 'Short name, e.g. "Upper A" or "Legs".' },
        reasoning: { type: 'string', description: 'One or two sentences on why: what it builds on and the progression.' },
        gym: { type: 'string', description: 'Optional gym name or id to check equipment against.' },
        exercises: {
          type: 'array',
          minItems: 1,
          maxItems: 15,
          items: {
            type: 'object',
            properties: {
              exercise: { type: 'string', description: 'Exact exercise name or id.' },
              rest_seconds: { type: 'integer', minimum: 0, maximum: 3600 },
              superset_group: { type: 'integer', minimum: 1, description: 'Same number = done as a superset.' },
              notes: { type: 'string', description: 'Cue shown in the app, e.g. "pause at the bottom".' },
              sets: { type: 'array', minItems: 1, maxItems: 12, items: setSchema },
            },
            required: ['exercise', 'sets'],
            additionalProperties: false,
          },
        },
      },
      required: ['planned_date', 'name', 'exercises'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    rpc: 'mcp_create_planned_session',
    args: (i) => ({ p_plan: i }),
  },
  {
    name: 'delete_planned_session',
    title: 'Delete planned session',
    description: 'Remove a planned session that has not been started yet. Logged workouts are never touched.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The plan id from list_planned_sessions.' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    rpc: 'mcp_delete_planned_session',
    args: (i) => ({ p_id: i.id }),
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

// The server answers at two addresses: .../gym-pal-mcp and .../gym-pal-mcp/mcp (the one in the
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
  return json({ error: error ?? 'unauthorized', error_description: description ?? 'Sign in to Gym Pal' }, 401, {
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
  if (!claims.client_id) return { ok: false, reason: 'Sign in through the Gym Pal connector' };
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
        serverInfo: { name: SERVER_NAME, title: 'Gym Pal', version: SERVER_VERSION },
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
      resource_name: 'Gym Pal',
      resource_documentation: 'https://github.com/eyal23/gym-pal/blob/main/docs/claude-connector.md',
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
