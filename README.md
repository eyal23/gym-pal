# Gym Pal

A personal workout logger (replacing Strong) with Claude as the coach.
Expo app on the phone, Supabase (Postgres) as the source of truth, an offline copy on the phone,
and a restricted database login that lets Claude read history and write plans.

```
app/                     Expo (React Native) app, Expo Router, TypeScript
supabase/migrations/     Database schema, security rules, Claude role, stats views, built-in exercises
supabase/tests/          SQL tests for permissions and stats (run on a plain Postgres)
scripts/exercises.json   Built-in exercise library (source for the seed migration and the importer)
scripts/strong-import/   Strong CSV -> SQL importer
```

The data model is described in the design doc (tables, sync rules, Claude's access).

## Database

Tables: `exercises`, `routines` / `routine_exercises` / `routine_sets`,
`planned_sessions` / `planned_exercises` / `planned_sets`, `workouts` / `workout_exercises` / `sets`,
`body_weights`, `profile`.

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

Claude's writes are stamped (`planned_sessions.created_by = 'claude'`, `routines.updated_by = 'claude'`).

### Run the tests

Needs only a local Postgres 15+:

```sh
PGHOST=localhost PGUSER=postgres supabase/tests/run.sh
node --test scripts/strong-import/import.test.mjs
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

## Not decided yet

- Sync engine for the offline copy (PowerSync is the front-runner; a hand-written sync on `updated_at` is the fallback).
  The schema already has what either needs.
