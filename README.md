# Gym Pal

A personal workout logger (replacing Strong) with Claude as the coach.
Expo app on the phone, Supabase (Postgres) as the source of truth, an offline copy on the phone,
and a restricted database login that lets Claude read history and write plans.

```
app/                     Expo (React Native) app, Expo Router, TypeScript
supabase/migrations/     Database schema, security rules, Claude role, stats views, built-in exercises
supabase/tests/          SQL tests for permissions and stats (run on a plain Postgres)
supabase/functions/gym-pal-mcp/  Claude connector: remote MCP server with per-person sign-in
supabase/functions/google-health/  Sends finished workouts to Google Health (optional)
plugins/haver-hadak/         Claude plugin: the connector plus the planning skill, one install
.claude-plugin/          Plugin marketplace file (add https://github.com/eyal23/gym-pal in Claude)
docs/claude-connector.md How friends add Gym Pal to Claude, and how it keeps accounts apart
docs/google-health.md    Google Health export: Google Cloud setup steps and limits
docs/google-sign-in.md   Sign in with Google: Google Cloud and Supabase setup steps
scripts/exercises.json   Built-in exercise library (source for the seed migration and the importer)
scripts/strong-import/   Strong CSV -> SQL importer
app/assets/exercises/    Exercise drawings (Everkinetic, CC BY-SA 4.0, see CREDITS.md there)
```

The data model is described in the design doc (tables, sync rules, Claude's access).

## Database

Tables: `exercises`, `routines` / `routine_exercises` / `routine_sets`,
`planned_sessions` / `planned_exercises` / `planned_sets`, `workouts` / `workout_exercises` / `sets`,
`body_weights`, `profile`.

The app no longer has routines: workouts start from Claude's plans or empty. The `routines` tables and
`workouts.routine_id` / `planned_sessions.routine_id` stay in the database so older rows are kept, but
the app doesn't read or sync them.

Every row has a client-generated UUID, `updated_at` (set by the server on every write) and `deleted_at`
(soft delete). Weights are kg. Assisted moves store a negative weight.

Stats views (read by Claude, mirrored in the app):

| View | What |
|---|---|
| `set_facts` | One row per completed working set: load (incl. body weight for dips, pull-ups...), e1RM, volume |
| `exercise_history` | Per exercise per workout: sets summary like `100kg×5 @8, 100kg×4`, top load, best e1RM |
| `personal_records` | Heaviest load, best e1RM, best set volume, most reps, with dates |
| `rep_records` | Most reps at each load |
| `weekly_muscle_volume` | Working sets per muscle per Monday week; secondary muscles count 0.5 |

### Who can do what

| | App (signed-in user) | Claude (`claude_agent`) | Anonymous |
|---|---|---|---|
| Read own data and views | yes | yes | no |
| Routines, plans | read/write | read/write, no hard delete | no |
| Custom exercises | read/write | add; edit only ones Claude added | no |
| Workouts, sets, body weight, profile | read/write | read only | no |

The **Claude connector** (`gym-pal-mcp`, for friends using their own accounts) signs each person in
through Supabase Auth's OAuth server and runs as that person: same access as the app for reading, but
writes limited to plans. See [docs/claude-connector.md](docs/claude-connector.md).

Claude's writes are stamped (`planned_sessions.created_by = 'claude'`, `routines.updated_by = 'claude'`).

### Run the tests

Needs only a local Postgres 15+:

```sh
PGHOST=localhost PGUSER=postgres supabase/tests/run.sh
node --test scripts/strong-import/import.test.mjs
node --experimental-strip-types --test supabase/tests/mcp_handler.test.mjs
node --experimental-strip-types --test supabase/tests/google_health_handler.test.mjs
```

## First-time setup

1. **Supabase project**: create one at supabase.com (free plan).
2. **Apply migrations**: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
3. **Create your user**: Dashboard > Authentication > Users > Add user (email + password, auto-confirm).
   Turn off public sign-ups: Authentication > Sign In / Providers > "Allow new users to sign up" off.
4. **Profile**: in the SQL editor, `insert into profile (user_id, timezone) values ('<your user id>', 'Asia/Jerusalem');`
   (use your own time zone).
5. **Enable Claude's login** (SQL editor, run once, keep the password out of git):
   ```sql
   alter role claude_agent with login password '<long random password>';
   alter role claude_agent set gympal.owner_id = '<your user id>';
   ```
   Claude connects through the session pooler as `claude_agent.<project-ref>`
   (Dashboard > Connect > Session pooler shows the host).
6. **App**: `cd app && cp .env.example .env`, fill in the project URL and publishable key, then
   `npm install && npx expo start` and open it in Expo Go on the iPhone.

## Import Strong history

In Strong: Settings > Export Data. Then:

```sh
node scripts/strong-import/import.mjs strong.csv --user <your user id> --tz Asia/Jerusalem --out import.sql
psql "<connection string>" -v ON_ERROR_STOP=1 -f import.sql
```

The script prints a summary first (workouts, sets, date range, unknown exercises). Re-running is safe.
If the file has no unit in its header, pass `--unit lbs` or `--unit kg` (default kg).
Exercises not in the built-in library are created as custom exercises with muscle `full_body`;
set their muscles afterwards so weekly volume is right.

## The app

Five tabs: **Today** (Claude's next planned session, what's coming up, the week at a glance), **History**,
**Exercises** (search, filters, per-exercise records and progress chart), **Progress** (weekly sets per
muscle, workouts per week, body weight) and **You** (goals and notes Claude reads, rest timer, sync).

The workout logger pre-fills every set from last session (or the plan's targets), shows target rep
ranges next to what you log, flags records as you tick sets, starts the rest timer automatically (with a
notification when the phone is locked), and supports supersets, warm-up/drop/failure sets and optional RPE.

Each exercise shows a small drawing of the movement in lists, plans, the workout logger and its own page.
The drawings are Everkinetic's (CC BY-SA 4.0, credited in `app/assets/exercises/CREDITS.md`). Which drawing
an exercise gets is set by name in `scripts/exercise-images.json`; run
`python3 scripts/gen-exercise-images.py <everkinetic/data checkout>` after changing it. Exercises without a
drawing show a muscle-group icon.

### Offline copy and sync

The phone keeps a full copy of your data in SQLite (`app/lib/db`) and works with no signal.
`app/lib/sync.ts` pushes rows changed on the phone (parents first) and pulls everything with a newer
`updated_at`. A row edited on the phone wins over the server copy until it has been pushed (last write wins).
Sync runs on launch, when the app comes back to the foreground, a few seconds after each change, and on
pull-to-refresh. No extra service or account is needed.

### Run it

```sh
cd app && cp .env.example .env   # project URL + publishable key
npm install && npx expo start    # open in Expo Go on the iPhone
```

Sign-up in the app needs Authentication > Sign In / Providers > "Allow new users to sign up" turned on.

**Demo mode** (no sign-in, no network; used for screenshots): load a user's data into a local Postgres,
run `PGDATABASE=... scripts/make-demo-data.sh <user id>` (writes the gitignored `app/public/demo-data.json`),
then `EXPO_PUBLIC_DEMO=1 npx expo start --web`.
