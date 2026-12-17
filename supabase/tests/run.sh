#!/usr/bin/env bash
# Applies every migration to a fresh scratch database and runs the SQL tests.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=gympal_test_$$
psql -q -d postgres -c "create database $DB" >/dev/null
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f supabase/tests/auth_stub.sql
for f in supabase/migrations/*.sql; do
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$f"
done
for t in supabase/tests/*_test.sql; do
  echo "== $t"
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$t" 2>&1 | grep -E "ok|FAIL|ERROR|PASSED" | sed "s/.*NOTICE:  //"
done
