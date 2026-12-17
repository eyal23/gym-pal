-- The app signs in as the `authenticated` role and reads/writes through the Data API.
-- Newer Supabase projects no longer grant table access to that role automatically, so the
-- app got "permission denied" (HTTP 403) on every table and showed no data.
-- Row level security (see 20261217120100) still limits every account to its own rows,
-- and built-in exercises stay read-only.
grant select, insert, update, delete on
  public.exercises,
  public.routines, public.routine_exercises, public.routine_sets,
  public.planned_sessions, public.planned_exercises, public.planned_sets,
  public.workouts, public.workout_exercises, public.sets,
  public.body_weights, public.profile
to authenticated;
