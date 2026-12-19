# Gym Pal with Claude

Gym Pal has a connector for Claude, so Claude can read your training and put planned sessions
straight into the app. Everyone signs in with their own Gym Pal account and only ever sees their own
data. Claude can read your history and add or remove plans; it can't change or delete a logged
workout.

## For friends: set it up (about 5 minutes)

You need a Claude account and a Gym Pal account.

1. **Gym Pal account.** Open <https://eyal23.github.io/gym-pal/> in Safari, tap **New here? Create an
   account**, and confirm the email Supabase sends you. Then Share > **Add to Home Screen** to use it
   like an app. (Want your Strong history? You > Import history in the app.)
2. **Install the Haver Hadak plugin** (the connector and the skill in one). On claude.ai in a browser or
   in the desktop app: Customize > Plugins > **Add** > **Add marketplace**, enter
   `https://github.com/eyal23/gym-pal`, then install **Haver Hadak** from it.
   In Claude Code instead: `/plugin install haver-hadak --marketplace eyal23/gym-pal`.
3. **Connect it.** Open the plugin (Customize > Plugins > Haver Hadak) and on its **Connectors** tab
   connect **haver-hadak**. A Gym Pal page opens: sign in with your Gym Pal email and password, check
   what it asks for, and press **Allow**. After that it works in every Claude app, the phone app included.
4. In the app, set your goal, days per week, workout length and split (You tab), and add your gym with the
   equipment it has (You > Gyms). Then ask Claude something like *"Plan my next two sessions in
   Gym Pal"*. Plans show up on the Today tab after the app syncs (open it or pull to refresh).

### If you can't use plugins: add the two parts by hand

1. **Connector**: open
   <https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Gym%20Pal&connectorUrl=https%3A%2F%2Fncrjzzuypvvzvxsrhxea.supabase.co%2Ffunctions%2Fv1%2Fgym-pal-mcp%2Fmcp>
   (or Customize > Connectors > **Add custom connector**, name `Gym Pal`, URL
   `https://ncrjzzuypvvzvxsrhxea.supabase.co/functions/v1/gym-pal-mcp/mcp`, advanced settings empty),
   press **Connect**, sign in and **Allow**. This also works from the Claude phone app.
2. **Skill**: download
   [SKILL.md](https://raw.githubusercontent.com/eyal23/gym-pal/main/plugins/haver-hadak/skills/plan-workouts/SKILL.md),
   then Customize > Skills > **Add** > **Upload skill**.

Don't do both: if you already added the connector and skill by hand, remove the skill before
installing the plugin, so Claude doesn't have two copies.

To disconnect: Customize > Plugins > Haver Hadak (or Customize > Connectors) > Disconnect.

## What the connector can do

| Tool | What it does |
|---|---|
| `get_training_overview` | Goal, days/week, split, notes for Claude, body weight, recent workouts, weekly sets per muscle, gyms, upcoming plans |
| `get_exercise_history` | Recent sessions, records and best reps at each load for one exercise |
| `list_exercises` | Exercises you can use, filtered by name, muscle or gym |
| `list_gyms` | Your gyms and what each has |
| `list_planned_sessions` | Plans from a date on |
| `create_planned_session` | Adds one plan (exercises, sets, rep ranges in kg, warm-up/normal/drop/failure, optional RPE) |
| `delete_planned_session` | Removes a plan that hasn't been started |

## How it keeps accounts apart

- **Sign-in is Supabase Auth's own OAuth 2.1 server.** Claude registers itself, you sign in on the
  Gym Pal consent page (`app/app/oauth/consent.tsx`) and press Allow. Claude then holds a token for
  your account only. There is no shared password or key, and the Edge Function has no service-role key.
- **Every call runs as you.** The function checks the token with Supabase Auth, refuses anything that
  isn't a connector token, and passes it to the database. Row level security limits every query to
  your own rows, exactly as in the app.
- **Connector tokens are read-only except for plans.** Connector tokens carry a `client_id` claim.
  Restrictive policies (migration `*_claude_connector.sql`) block every insert, update and delete for
  such tokens on workouts, sets, body weight, profile, exercises, routines and gyms, and block hard
  deletes of plans. So even a leaked connector token can't change logged training.
- Plans are written by one SQL function in one transaction and stamped `created_by = 'claude'`.

The plugin lives in `plugins/haver-hadak/` (manifest, `.mcp.json` with the connector address, and
the skill), listed by the marketplace file `.claude-plugin/marketplace.json` at the repo root.

Tests: `supabase/tests/connector_test.sql` (database rules and functions, run with
`supabase/tests/run.sh`) and `supabase/tests/mcp_handler.test.mjs` (the MCP server,
`node --experimental-strip-types --test supabase/tests/mcp_handler.test.mjs`).

Privacy policy (also linked from the plugin): https://eyal23.github.io/gym-pal/privacy/ . Its
source is `app/web/privacy.html`.

## For the owner: one-time Supabase settings

These are dashboard settings; the connector can't work until they are on.

1. **Authentication > OAuth Server**: turn on the OAuth 2.1 server, set **Authorization Path** to
   `/oauth/consent`, and turn on **Dynamic client registration** (Claude registers itself).
2. **Authentication > URL Configuration**: **Site URL** must be `https://eyal23.github.io/gym-pal`,
   so the consent page is `https://eyal23.github.io/gym-pal/oauth/consent`.
3. **Authentication > Sign In / Providers > "Allow new users to sign up"**: on, so friends can create
   accounts in the app. To keep sign-ups closed instead, invite each friend from
   Authentication > Users > **Invite user**. Supabase's built-in email sender only sends a few emails
   an hour, which is fine for a handful of friends.

Deploy (already done for project `ncrjzzuypvvzvxsrhxea`):

```sh
npx supabase db push
npx supabase functions deploy gym-pal-mcp --no-verify-jwt
```

The function must run with JWT verification off: it answers signed-out requests with the `401` that
starts sign-in, and checks every token itself.

## Troubleshooting

- **"Couldn't reach the MCP server" or sign-in fails at once**: the OAuth server or dynamic client
  registration is off (owner step 1).
- **The sign-in page is a 404 or the Gym Pal home screen**: the Site URL or Authorization Path is
  wrong (owner step 2).
- **"Sign-ups are closed right now"** in the app: owner step 3.
- **A plan doesn't show in the app**: open Gym Pal or pull to refresh on Today; it syncs then.
