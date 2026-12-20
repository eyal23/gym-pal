// Supermarket prices connector for Claude: https://<project-ref>.supabase.co/functions/v1/prices-mcp
// Deployed with JWT verification off, because the function answers unauthenticated requests with
// the OAuth 401 that starts sign-in, and checks every token itself (see handler.ts).
import { handle } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
// The publishable (anon) key only identifies the project; the person's token decides access.
const apiKey = Deno.env.get('SUPABASE_ANON_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default;

Deno.serve((req) =>
  handle(req, { supabaseUrl, apiKey }).catch((err) => {
    console.error(err);
    return new Response(JSON.stringify({ error: 'Internal error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }),
);
