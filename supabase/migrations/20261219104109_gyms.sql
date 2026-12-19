-- Gyms: which exercises each gym the user trains at can do, so plans only use what's there.
--
-- gyms           one row per gym (e.g. "Office")
-- gym_exercises  one row per exercise a gym has (soft-deleted when removed; the app revives the
--                same row if it is added back, so the unique index never trips during a sync)
--
-- App (authenticated): full access to its own rows.
-- Claude (claude_agent): read only, to pick exercises a gym can do when planning.

create table public.gyms (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  notes       text,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table public.gym_exercises (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default public.current_owner() references auth.users (id) on delete cascade,
  gym_id       uuid not null references public.gyms (id) on delete cascade,
  exercise_id  uuid not null references public.exercises (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

create index on public.gyms (user_id);
create index on public.gym_exercises (gym_id);
create index on public.gym_exercises (exercise_id);
create unique index gym_exercises_uq on public.gym_exercises (gym_id, exercise_id) where deleted_at is null;

do $$
declare t text;
begin
  foreach t in array array['gyms', 'gym_exercises']
  loop
    execute format('create index %I on public.%I (updated_at)', t || '_updated_at_idx', t);
    execute format('create trigger touch_updated_at before update on public.%I
                    for each row execute function public.touch_updated_at()', t);

    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format($p$create policy owner_all on public.%I for all to authenticated
                      using (user_id = (select auth.uid()))
                      with check (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy claude_read on public.%I for select to claude_agent
                      using (user_id = public.current_owner())$p$, t);

    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from claude_agent', t);
    execute format('grant select on public.%I to claude_agent', t);
  end loop;
end $$;

-- A gym link must stay inside one account: the exercise is built-in or the user's own,
-- and the gym is the user's own.
create or replace function public.check_gym_exercise_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.gyms g where g.id = new.gym_id and g.user_id = new.user_id) then
    raise exception 'gym % does not belong to this user', new.gym_id;
  end if;
  if not exists (select 1 from public.exercises e
                 where e.id = new.exercise_id and (e.user_id is null or e.user_id = new.user_id)) then
    raise exception 'exercise % does not belong to this user', new.exercise_id;
  end if;
  return new;
end;
$$;

create trigger check_gym_exercise_owner before insert or update on public.gym_exercises
  for each row execute function public.check_gym_exercise_owner();
