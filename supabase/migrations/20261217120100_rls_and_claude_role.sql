-- Row level security for the app, and a restricted database login for Claude.
--
-- App (role "authenticated"): full access to its own rows; read-only access to built-in exercises.
-- Claude (role "claude_agent"):
--   read   everything that belongs to the owner, plus the stats views
--   write  routines, routine_exercises, routine_sets,
--          planned_sessions, planned_exercises, planned_sets,
--          custom exercises
--   never  workouts, workout_exercises, sets, body_weights, profile; never hard-deletes anything
-- The role is created without a login. Enabling it is a manual one-off step (see supabase/README.md),
-- so no password ever lives in this repo.

-- ---------------------------------------------------------------------------
-- No anonymous access at all.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere and add the owner policy for the app.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['routines','routine_exercises','routine_sets',
                           'planned_sessions','planned_exercises','planned_sets',
                           'workouts','workout_exercises','sets','body_weights','profile']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format($p$create policy owner_all on public.%I for all to authenticated
                      using (user_id = (select auth.uid()))
                      with check (user_id = (select auth.uid()))$p$, t);
  end loop;
end $$;

alter table public.exercises enable row level security;
alter table public.exercises force row level security;
create policy read_builtin_and_own on public.exercises for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy write_own on public.exercises for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy update_own on public.exercises for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy delete_own on public.exercises for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Claude's role
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'claude_agent') then
    create role claude_agent nologin noinherit;
  end if;
end $$;

-- Keep Claude's queries cheap and bounded.
alter role claude_agent set statement_timeout = '15s';

grant usage on schema public to claude_agent;

grant select on all tables in schema public to claude_agent;
alter default privileges in schema public grant select on tables to claude_agent;

grant insert, update on
  public.exercises,
  public.routines, public.routine_exercises, public.routine_sets,
  public.planned_sessions, public.planned_exercises, public.planned_sets
to claude_agent;

-- Read policies: everything the owner owns.
do $$
declare t text;
begin
  foreach t in array array['routines','routine_exercises','routine_sets',
                           'planned_sessions','planned_exercises','planned_sets',
                           'workouts','workout_exercises','sets','body_weights','profile']
  loop
    execute format($p$create policy claude_read on public.%I for select to claude_agent
                      using (user_id = public.current_owner())$p$, t);
  end loop;

  foreach t in array array['routines','routine_exercises','routine_sets',
                           'planned_sessions','planned_exercises','planned_sets']
  loop
    execute format($p$create policy claude_insert on public.%I for insert to claude_agent
                      with check (user_id = public.current_owner())$p$, t);
    execute format($p$create policy claude_update on public.%I for update to claude_agent
                      using (user_id = public.current_owner())
                      with check (user_id = public.current_owner())$p$, t);
  end loop;
end $$;

create policy claude_read on public.exercises for select to claude_agent
  using (user_id is null or user_id = public.current_owner());
create policy claude_insert on public.exercises for insert to claude_agent
  with check (user_id = public.current_owner());
create policy claude_update on public.exercises for update to claude_agent
  using (user_id = public.current_owner() and created_by = 'claude')
  with check (user_id = public.current_owner());

-- ---------------------------------------------------------------------------
-- Stamp Claude's writes so the app can show "planned by Claude".
-- ---------------------------------------------------------------------------
create or replace function public.stamp_claude_author() returns trigger
language plpgsql as $$
begin
  if current_user = 'claude_agent' then
    if tg_table_name in ('planned_sessions', 'exercises') and tg_op = 'INSERT' then
      new.created_by := 'claude';
    elsif tg_table_name = 'routines' then
      new.updated_by := 'claude';
    end if;
  elsif tg_table_name = 'routines' then
    new.updated_by := 'user';
  end if;
  return new;
end;
$$;

create trigger stamp_claude_author before insert on public.planned_sessions
  for each row execute function public.stamp_claude_author();
create trigger stamp_claude_author before insert on public.exercises
  for each row execute function public.stamp_claude_author();
create trigger stamp_claude_author before insert or update on public.routines
  for each row execute function public.stamp_claude_author();
