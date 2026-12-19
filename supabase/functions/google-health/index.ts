// Google Health export: https://<project-ref>.supabase.co/functions/v1/google-health
// Deployed with JWT verification off: Google's redirect to /callback carries no Supabase token,
// and every other route checks the user's token itself (see handler.ts).
//
// Secrets (Dashboard > Edge Functions > Secrets):
//   GOOGLE_HEALTH_CLIENT_ID, GOOGLE_HEALTH_CLIENT_SECRET   from the Google Cloud OAuth client
//   GYM_PAL_APP_URL (optional)                             defaults to https://eyal23.github.io/gym-pal/
import { handle } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const apiKey = Deno.env.get('SUPABASE_ANON_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;

Deno.serve((req) =>
  handle(req, {
    supabaseUrl,
    apiKey,
    serviceKey,
    clientId: Deno.env.get('GOOGLE_HEALTH_CLIENT_ID') || undefined,
    clientSecret: Deno.env.get('GOOGLE_HEALTH_CLIENT_SECRET') || undefined,
    appUrl: Deno.env.get('GYM_PAL_APP_URL') || 'https://eyal23.github.io/gym-pal/',
  }).catch((err) => {
    console.error(err);
    return Response.json(
      { error: 'Something went wrong on the server.' },
      { status: 500, headers: { 'Access-Control-Allow-Origin': '*' } },
    );
  }),
);
