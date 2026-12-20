// prices-ingest: where the supermarket-prices loader (GitHub Actions, scripts/prices/load.py) delivers
// the parsed price files. No password or shared secret: each request carries the GitHub Actions OIDC
// token of the run, signed by GitHub, and we accept it only for this repository's prices-load
// workflow on an allowed branch. The rows are then written by SQL functions only the service role
// may call (supabase/migrations/*_prices_ingest.sql).

export interface Env {
  supabaseUrl: string;
  serviceKey: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export const ISSUER = 'https://token.actions.githubusercontent.com';
export const AUDIENCE = 'gym-pal-prices-ingest';
export const REPOSITORY = 'eyal23/gym-pal';
// Workflow file and branches whose runs may write. The feature branch is here only until the merge.
export const WORKFLOW_REFS = [
  'eyal23/gym-pal/.github/workflows/prices-load.yml@refs/heads/main',
  'eyal23/gym-pal/.github/workflows/prices-load.yml@refs/heads/claude/supermarket-prices',
];
const ROUTES: Record<string, string> = { chain: 'prices_ingest_chain', store: 'prices_ingest_store', run: 'prices_ingest_run' };
const MAX_BODY = 12 * 1024 * 1024;

type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { at: number; keys: Jwk[] } | null = null;

function b64urlBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
function b64urlJson(s: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
}

async function keys(env: Env, refresh = false): Promise<Jwk[]> {
  const now = (env.now ?? Date.now)();
  if (!refresh && jwksCache && now - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await (env.fetch ?? fetch)(`${ISSUER}/.well-known/jwks`);
  if (!res.ok) throw new Error(`JWKS ${res.status}`);
  jwksCache = { at: now, keys: ((await res.json()) as { keys: Jwk[] }).keys };
  return jwksCache.keys;
}

/** Verifies a GitHub Actions OIDC token. Returns the claims, or a reason it was refused. */
export async function verifyGithubToken(env: Env, token: string): Promise<{ ok: true; claims: Record<string, unknown> } | { ok: false; reason: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed token' };
  let header: Record<string, unknown>, claims: Record<string, unknown>;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
  } catch {
    return { ok: false, reason: 'malformed token' };
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return { ok: false, reason: 'unexpected algorithm' };
  let jwk = (await keys(env)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await keys(env, true)).find((k) => k.kid === header.kid);
  if (!jwk) return { ok: false, reason: 'unknown signing key' };
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return { ok: false, reason: 'bad signature' };
  const now = Math.floor((env.now ?? Date.now)() / 1000);
  if (claims.iss !== ISSUER) return { ok: false, reason: 'wrong issuer' };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(AUDIENCE)) return { ok: false, reason: 'wrong audience' };
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) return { ok: false, reason: 'expired' };
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return { ok: false, reason: 'not yet valid' };
  if (claims.repository !== REPOSITORY) return { ok: false, reason: 'wrong repository' };
  if (!WORKFLOW_REFS.includes(String(claims.job_workflow_ref))) return { ok: false, reason: 'workflow or branch not allowed' };
  return { ok: true, claims };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function handle(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
  const route = new URL(req.url).pathname.replace(/\/+$/, '').split('/').pop() ?? '';
  const rpc = ROUTES[route];
  if (!rpc) return json({ error: 'Not found' }, 404);
  const token = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]?.trim();
  if (!token) return json({ error: 'unauthorized' }, 401);
  const v = await verifyGithubToken(env, token);
  if (!v.ok) {
    console.warn('prices-ingest refused:', v.reason);
    return json({ error: 'unauthorized', reason: v.reason }, 401);
  }
  const body = await req.text();
  if (body.length > MAX_BODY) return json({ error: 'too large' }, 413);
  if (!body.trimStart().startsWith('{')) return json({ error: 'expected a JSON object' }, 400);
  const headers: Record<string, string> = { apikey: env.serviceKey, 'Content-Type': 'application/json' };
  if (env.serviceKey.startsWith('ey')) headers.Authorization = `Bearer ${env.serviceKey}`; // legacy service_role JWT
  const res = await (env.fetch ?? fetch)(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/${rpc}`, {
    method: 'POST',
    headers,
    body: `{"p":${body}}`, // passed through unparsed; Postgres reads it as jsonb
  });
  const text = await res.text();
  return new Response(text, { status: res.ok ? 200 : 502, headers: { 'Content-Type': 'application/json' } });
}
