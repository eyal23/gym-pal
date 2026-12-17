#!/usr/bin/env python3
"""Regenerates supabase/migrations/*_builtin_exercises.sql from scripts/exercises.json.
Only edit the migration this way before it has been applied; afterwards add a new migration."""
import json, pathlib, uuid

root = pathlib.Path(__file__).resolve().parent.parent
rows = json.loads((root / 'scripts/exercises.json').read_text())
NS = uuid.UUID('6f1c1c39-7a37-4d2b-9a55-0b8b4a3f2d10')  # same namespace as scripts/strong-import/import.mjs
STRONG_ALIAS = {'Tuck Front Lever': 'Tuck Front'}

def q(s):
    return "'" + s.replace("'", "''") + "'"

vals = []
for name, eq, primary, secondary, tracking, bw in rows:
    arr = "'{" + ",".join(secondary) + "}'::public.muscle[]"
    vals.append(f"  ('{uuid.uuid5(NS, name)}', null, {q(name)}, '{eq}', '{primary}', {arr}, '{tracking}', "
                f"{str(bw).lower()}, {q(STRONG_ALIAS.get(name, name))}, 'user')")
sql = "\n".join([
    "-- Built-in exercise library (user_id null = shared, read-only for the app).",
    "-- Names follow Strong's \"Name (Equipment)\" style so imported history matches automatically.",
    "-- Generated from scripts/exercises.json. Fixed UUIDs (v5 of the name) keep ids stable across environments.",
    "insert into public.exercises (id, user_id, name, equipment, primary_muscle, secondary_muscles, tracking_type, uses_bodyweight, strong_name, created_by)",
    "values",
    ",\n".join(vals),
    "on conflict (id) do nothing;",
]) + "\n"
(root / 'supabase/migrations/20261217120300_builtin_exercises.sql').write_text(sql)
print(f"{len(rows)} exercises")
