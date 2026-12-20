// Receives parsed supermarket price files from the prices-load GitHub Actions workflow.
// Deployed with JWT verification off: callers present a GitHub Actions OIDC token, checked in handler.ts.
import { handle } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceKey =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;

Deno.serve((req) =>
  handle(req, { supabaseUrl, serviceKey }).catch((err) => {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Internal error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }),
);
