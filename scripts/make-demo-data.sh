#!/usr/bin/env bash
# Dumps one user's data from a Postgres that has the Gym Pal schema into app/public/demo-data.json,
# for running the app in demo mode (EXPO_PUBLIC_DEMO=1: no sign-in, no network).
# The file holds real training history, so it is gitignored.
# Usage: PGDATABASE=... scripts/make-demo-data.sh <user-uuid>
set -euo pipefail
cd "$(dirname "$0")/.."
USER_ID="$1"
OUT=app/public/demo-data.json
mkdir -p app/public
{
  printf '{"userId":"%s","tables":{' "$USER_ID"
  first=1
  for t in exercises routines routine_exercises routine_sets planned_sessions planned_exercises planned_sets workouts workout_exercises sets body_weights profile; do
    [ $first = 1 ] || printf ','
    first=0
    printf '"%s":' "$t"
    psql -At -v ON_ERROR_STOP=1 -c "select coalesce(json_agg(t), '[]') from public.$t t where t.user_id = '$USER_ID'$( [ $t = exercises ] && echo ' or t.user_id is null')"
  done
  printf '}}'
} > "$OUT"
echo "wrote $OUT ($(wc -c < "$OUT") bytes)"
