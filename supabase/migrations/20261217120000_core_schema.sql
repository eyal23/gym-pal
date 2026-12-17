-- Gym Pal core schema.
-- Rules for every table (see the data model doc):
--   * id is a UUID generated on the phone (default here only for server-side inserts).
--   * updated_at is set by the server on every write; deleted_at marks a soft delete.
--   * all weights are kg.
--   * every row belongs to one user (user_id), enforced by RLS in a later migration.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.equipment as enum ('barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'kettlebell', 'band', 'other');
create type public.tracking_type as enum ('weight_reps', 'reps', 'time', 'distance', 'weight_time', 'distance_time');
create type public.set_type as enum ('warmup', 'normal', 'drop', 'failure');
create type public.plan_status as enum ('planned', 'started', 'done', 'skipped');
create type public.author as enum ('user', 'claude');
create type public.muscle as enum (
  'chest', 'upper_back', 'lats', 'lower_back', 'traps',
  'front_delts', 'side_delts', 'rear_delts',
  'biceps', 'triceps', 'forearms',
  'abs', 'obliques',
  'quads', 'hamstrings', 'glutes', 'adductors', 'abductors', 'calves',
  'neck', 'full_body', 'cardio'
);

-- ---------------------------------------------------------------------------
-- Who owns new rows. App users: their auth.uid(). The Claude login has no JWT,
-- so it is pinned to one owner with: alter role claude_agent set gympal.owner_id = '<uuid>';
-- ---------------------------------------------------------------------------
create or replace function public.current_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid(), nullif(current_setting('gympal.owner_id', true), '')::uuid)
$$;

-- ---------------------------------------------------------------------------
-- Shared trigger: server owns updated_at (last write to arrive wins).
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Exercise library
-- user_id is null for built-in exercises (shared, read-only); set for custom ones.
-- ---------------------------------------------------------------------------
create table public.exercises (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid default public.current_owner() references auth.users (id) on delete cascade,
  name              text not null check (length(trim(name)) > 0),
  equipment         public.equipment not null default 'other',
  primary_muscle    public.muscle not null,
  secondary_muscles public.muscle[] not null default '{}',
  tracking_type     public.tracking_type not null default 'weight_reps',
  uses_bodyweight   boolean not null default false,
  default_rest_seconds integer check (default_rest_seconds between 0 and 3600),
  notes             text,
  archived          boolean not null default false,
  created_by        public.author not null default 'user',
  strong_name       text,          -- exact name used in Strong exports, for import matching
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz
);
create unique index exercises_builtin_name_uq on public.exercises (lower(name)) where user_id is null and deleted_at is null;
create unique index exercises_custom_name_uq  on public.exercises (user_id, lower(name)) where user_id is not null and deleted_at is null;

-- ---------------------------------------------------------------------------
-- Routines (templates)
-- ---------------------------------------------------------------------------
create table public.routines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  name        text not null,
  folder      text,
  notes       text,
  sort_order  integer not null default 0,
  updated_by  public.author not null default 'user',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table public.routine_exercises (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  routine_id            uuid not null references public.routines (id) on delete cascade,
  exercise_id           uuid not null references public.exercises (id),
  position              integer not null,
  superset_group        integer,
  rest_seconds_override integer check (rest_seconds_override between 0 and 3600),
  notes                 text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz
);

create table public.routine_sets (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  routine_exercise_id uuid not null references public.routine_exercises (id) on delete cascade,
  position            integer not null,
  set_type            public.set_type not null default 'normal',
  target_reps_min     integer check (target_reps_min >= 0),
  target_reps_max     integer check (target_reps_max >= 0),
  target_weight_kg    numeric(6,2) check (target_weight_kg >= 0),
  target_seconds      integer check (target_seconds >= 0),
  target_rpe          numeric(3,1) check (target_rpe between 1 and 10),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  check (target_reps_min is null or target_reps_max is null or target_reps_min <= target_reps_max)
);

-- ---------------------------------------------------------------------------
-- Planned sessions (dated plans, mostly written by Claude)
-- ---------------------------------------------------------------------------
create table public.planned_sessions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  planned_date      date not null,
  name              text not null,
  status            public.plan_status not null default 'planned',
  created_by        public.author not null default 'user',
  reasoning         text,          -- Claude's short explanation of the plan
  routine_id        uuid references public.routines (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

create table public.planned_exercises (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  planned_session_id    uuid not null references public.planned_sessions (id) on delete cascade,
  exercise_id           uuid not null references public.exercises (id),
  position              integer not null,
  superset_group        integer,
  rest_seconds_override integer check (rest_seconds_override between 0 and 3600),
  notes                 text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz
);

create table public.planned_sets (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  planned_exercise_id uuid not null references public.planned_exercises (id) on delete cascade,
  position            integer not null,
  set_type            public.set_type not null default 'normal',
  target_reps_min     integer check (target_reps_min >= 0),
  target_reps_max     integer check (target_reps_max >= 0),
  target_weight_kg    numeric(6,2) check (target_weight_kg >= 0),
  target_seconds      integer check (target_seconds >= 0),
  target_rpe          numeric(3,1) check (target_rpe between 1 and 10),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  check (target_reps_min is null or target_reps_max is null or target_reps_min <= target_reps_max)
);

-- ---------------------------------------------------------------------------
-- Workouts (what was actually done)
-- ---------------------------------------------------------------------------
create table public.workouts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  name               text not null,
  started_at         timestamptz not null,
  finished_at        timestamptz,
  notes              text,
  routine_id         uuid references public.routines (id) on delete set null,
  planned_session_id uuid references public.planned_sessions (id) on delete set null,
  imported_from      text,          -- 'strong' for imported history, null otherwise
  import_key         text,          -- stable key from the import source, makes re-imports idempotent
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  check (finished_at is null or finished_at >= started_at)
);
create unique index workouts_import_key_uq on public.workouts (user_id, import_key) where import_key is not null;

create table public.workout_exercises (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  workout_id     uuid not null references public.workouts (id) on delete cascade,
  exercise_id    uuid not null references public.exercises (id),
  position       integer not null,
  superset_group integer,
  rest_seconds   integer check (rest_seconds between 0 and 3600),
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

create table public.sets (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  workout_exercise_id uuid not null references public.workout_exercises (id) on delete cascade,
  position            integer not null,
  set_type            public.set_type not null default 'normal',
  weight_kg           numeric(6,2) check (weight_kg >= -500),  -- added load; negative = assisted
  reps                integer check (reps >= 0),
  seconds             integer check (seconds >= 0),
  metres              numeric(9,2) check (metres >= 0),
  rpe                 numeric(3,1) check (rpe between 1 and 10),
  completed_at        timestamptz,     -- null = not ticked yet
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz
);

-- ---------------------------------------------------------------------------
-- You
-- ---------------------------------------------------------------------------
create table public.body_weights (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  measured_on date not null,
  weight_kg   numeric(5,2) not null check (weight_kg > 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create unique index body_weights_day_uq on public.body_weights (user_id, measured_on) where deleted_at is null;

create table public.profile (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default public.current_owner() unique references auth.users (id) on delete cascade,
  goal                text not null default 'strength',
  days_per_week       integer check (days_per_week between 1 and 7),
  preferred_split     text,
  notes_for_claude    text,           -- injuries, missing equipment, preferences
  timezone            text not null default 'UTC',  -- IANA name; decides which day/week a workout falls in
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz
);

-- ---------------------------------------------------------------------------
-- Indexes for foreign keys and the queries the app and Claude run most
-- ---------------------------------------------------------------------------
create index on public.routine_exercises (routine_id);
create index on public.routine_sets (routine_exercise_id);
create index on public.planned_sessions (user_id, planned_date);
create index on public.planned_exercises (planned_session_id);
create index on public.planned_sets (planned_exercise_id);
create index on public.workouts (user_id, started_at desc);
create index on public.workout_exercises (workout_id);
create index on public.workout_exercises (exercise_id);
create index on public.sets (workout_exercise_id);
create index on public.body_weights (user_id, measured_on desc);

-- Sync pulls "everything changed since X" per table.
do $$
declare t text;
begin
  foreach t in array array['exercises','routines','routine_exercises','routine_sets',
                           'planned_sessions','planned_exercises','planned_sets',
                           'workouts','workout_exercises','sets','body_weights','profile']
  loop
    execute format('create index %I on public.%I (updated_at)', t || '_updated_at_idx', t);
    execute format('create trigger touch_updated_at before update on public.%I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;
