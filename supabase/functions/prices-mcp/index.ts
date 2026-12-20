// Supermarket prices connector for Claude: https://<project-ref>.supabase.co/functions/v1/prices-mcp/mcp
// No sign-in: deployed with JWT verification off. Abuse limits are in handler.ts.
import { handle } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
// Only this function holds the key; the SQL functions it calls are granted to the service role alone.
const serviceKey =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;

Deno.serve((req) =>
  handle(req, { supabaseUrl, serviceKey }).catch((err) => {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Internal error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }),
);
