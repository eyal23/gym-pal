-- Gym Pal connector for Claude.
--
-- The gym-pal-mcp Edge Function is a remote MCP server that anyone with a Gym Pal account can add
-- to Claude as a custom connector. Each person signs in to their own account through Supabase Auth's
-- OAuth 2.1 server, so every request carries that person's own token and row level security keeps
-- them inside their own rows. Tokens issued that way carry a `client_id` claim; app sessions don't.
--
-- This migration:
--   1. Makes every table except plans read-only for connector tokens (restrictive policies), so even
--      a leaked connector token can never change logged workouts, body weight, profile, gyms,
--      exercises or routines.
--   2. Adds the functions the connector calls. They run with the caller's rights (security invoker),
--      so RLS decides what each caller can see and write. A plan is written in one transaction.

-- ---------------------------------------------------------------------------
-- 1. Connector tokens: read everything you own, write plans only.
-- ---------------------------------------------------------------------------
create or replace function public.is_oauth_client() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'client_id', '') <> ''
$$;
revoke execute on function public.is_oauth_client() from public, anon;
grant execute on function public.is_oauth_client() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['workouts','workout_exercises','sets','body_weights','profile',
                           'exercises','routines','routine_exercises','routine_sets',
                           'gyms','gym_exercises']
  loop
    execute format($p$create policy connector_no_insert on public.%I as restrictive for insert to authenticated
                      with check (not (select public.is_oauth_client()))$p$, t);
    execute format($p$create policy connector_no_update on public.%I as restrictive for update to authenticated
                      using (not (select public.is_oauth_client()))$p$, t);
    execute format($p$create policy connector_no_delete on public.%I as restrictive for delete to authenticated
                      using (not (select public.is_oauth_client()))$p$, t);
  end loop;
  -- Plans: the connector may add and soft-delete them, never hard-delete.
  foreach t in array array['planned_sessions','planned_exercises','planned_sets']
  loop
    execute format($p$create policy connector_no_delete on public.%I as restrictive for delete to authenticated
                      using (not (select public.is_oauth_client()))$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Functions the connector calls (all return jsonb).
-- ---------------------------------------------------------------------------
create or replace function public.mcp_user() returns uuid
language plpgsql stable set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  return u;
end $$;

-- The caller's time zone (from their profile), for "today" and dates.
create or replace function public.mcp_tz() returns text
language sql stable set search_path = '' as $$
  select coalesce((select p.timezone from public.profile p where p.deleted_at is null
                   order by p.created_at limit 1), 'UTC')
$$;

-- Exercise by id or exact name (case-insensitive). The caller's own custom exercise wins over a
-- built-in one with the same name. RLS limits it to built-ins and the caller's own.
create or replace function public.mcp_resolve_exercise(p text) returns uuid
language sql stable set search_path = '' as $$
  select e.id from public.exercises e
  where e.deleted_at is null
    and (e.id::text = lower(trim(p)) or lower(e.name) = lower(trim(p)))
  order by (e.user_id is not null) desc
  limit 1
$$;

-- Gym by id or name (case-insensitive).
create or replace function public.mcp_resolve_gym(p text) returns uuid
language sql stable set search_path = '' as $$
  select g.id from public.gyms g
  where g.deleted_at is null
    and (g.id::text = lower(trim(p)) or lower(g.name) = lower(trim(p)))
  order by g.sort_order, g.created_at
  limit 1
$$;

create or replace function public.mcp_gym_not_found(p text) returns text
language sql stable set search_path = '' as $$
  select format('No gym called "%s". Your gyms: %s', p,
                coalesce((select string_agg(g.name, ', ' order by g.sort_order, g.name)
                          from public.gyms g where g.deleted_at is null), 'none yet (add one in the app: You > Gyms)'))
$$;

-- One planned session with its exercises and target sets.
create or replace function public.mcp_planned_session_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id,
    'planned_date', s.planned_date,
    'name', s.name,
    'status', s.status,
    'created_by', s.created_by,
    'reasoning', s.reasoning,
    'exercises', coalesce((
      select jsonb_agg(jsonb_build_object(
        'position', pe.position,
        'exercise', e.name,
        'exercise_id', e.id,
        'superset_group', pe.superset_group,
        'rest_seconds', pe.rest_seconds_override,
        'notes', pe.notes,
        'sets', coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'set_type', st.set_type,
            'reps_min', st.target_reps_min,
            'reps_max', st.target_reps_max,
            'weight_kg', st.target_weight_kg,
            'seconds', st.target_seconds,
            'rpe', st.target_rpe)) order by st.position)
          from public.planned_sets st
          where st.planned_exercise_id = pe.id and st.deleted_at is null), '[]'::jsonb)
      ) order by pe.position)
      from public.planned_exercises pe
      join public.exercises e on e.id = pe.exercise_id
      where pe.planned_session_id = s.id and pe.deleted_at is null), '[]'::jsonb)
  )
  from public.planned_sessions s
  where s.id = p_id and s.deleted_at is null
$$;

-- Overview for planning: profile, recent workouts, weekly sets per muscle, gyms and upcoming plans.
create or replace function public.mcp_training_overview(p_days integer default 28) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid   uuid := public.mcp_user();
  v_tz    text := public.mcp_tz();
  v_today date := (now() at time zone public.mcp_tz())::date;
  v_days  integer := least(greatest(coalesce(p_days, 28), 1), 120);
begin
  return jsonb_build_object(
    'today', v_today,
    'timezone', v_tz,
    'profile', (select jsonb_build_object('goal', p.goal, 'days_per_week', p.days_per_week,
                                          'preferred_split', p.preferred_split,
                                          'notes_for_claude', p.notes_for_claude)
                from public.profile p where p.deleted_at is null order by p.created_at limit 1),
    'latest_body_weight', (select jsonb_build_object('kg', b.weight_kg, 'date', b.measured_on)
                           from public.body_weights b where b.deleted_at is null
                           order by b.measured_on desc limit 1),
    'workouts_logged', (select jsonb_build_object(
                          'total', count(*),
                          'first', min((w.started_at at time zone v_tz)::date),
                          'last',  max((w.started_at at time zone v_tz)::date))
                        from public.workouts w where w.deleted_at is null),
    'recent_workouts', coalesce((
      select jsonb_agg(x.j order by x.started_at desc)
      from (
        select w.started_at, jsonb_build_object(
          'date', (w.started_at at time zone v_tz)::date,
          'name', w.name,
          'minutes', round(extract(epoch from (w.finished_at - w.started_at)) / 60),
          'exercises', coalesce((
            select jsonb_agg(jsonb_build_object('exercise', h.exercise_name, 'sets', h.sets_summary,
                                                'best_e1rm_kg', h.best_e1rm_kg)
                             order by (select min(we.position) from public.workout_exercises we
                                       where we.workout_id = w.id and we.exercise_id = h.exercise_id
                                         and we.deleted_at is null))
            from public.exercise_history h where h.workout_id = w.id), '[]'::jsonb)) as j
        from public.workouts w
        where w.deleted_at is null
          and w.started_at >= (v_today - v_days)::timestamp at time zone v_tz
        order by w.started_at desc
        limit 40
      ) x), '[]'::jsonb),
    'weekly_sets_per_muscle', coalesce((
      select jsonb_object_agg(wk.week_start, wk.muscles order by wk.week_start desc)
      from (
        select v.week_start, jsonb_object_agg(v.muscle, v.sets order by v.sets desc) as muscles
        from public.weekly_muscle_volume v
        where v.week_start >= date_trunc('week', v_today - 21)::date
        group by v.week_start
      ) wk), '{}'::jsonb),
    'gyms', coalesce((
      select jsonb_agg(jsonb_build_object('name', g.name, 'exercises',
               (select count(*) from public.gym_exercises ge where ge.gym_id = g.id and ge.deleted_at is null))
             order by g.sort_order, g.name)
      from public.gyms g where g.deleted_at is null), '[]'::jsonb),
    'upcoming_plans', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'planned_date', s.planned_date, 'name', s.name,
                                          'created_by', s.created_by)
             order by s.planned_date)
      from public.planned_sessions s
      where s.deleted_at is null and s.status = 'planned' and s.planned_date >= v_today), '[]'::jsonb)
  );
end $$;

-- History and records for one exercise. With no exact match, returns close matches to pick from.
create or replace function public.mcp_exercise_history(p_exercise text, p_limit integer default 10) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := public.mcp_user();
  v_id  uuid := public.mcp_resolve_exercise(p_exercise);
  v_lim integer := least(greatest(coalesce(p_limit, 10), 1), 30);
begin
  if v_id is null then
    return jsonb_build_object(
      'error', format('No exercise called "%s".', p_exercise),
      'close_matches', coalesce((
        select jsonb_agg(e.name order by e.name)
        from (select e.name from public.exercises e
              where e.deleted_at is null and e.name ilike '%' || trim(p_exercise) || '%'
              order by e.name limit 15) e), '[]'::jsonb));
  end if;

  return jsonb_build_object(
    'exercise', (select jsonb_build_object('id', e.id, 'name', e.name, 'equipment', e.equipment,
                                           'primary_muscle', e.primary_muscle,
                                           'secondary_muscles', e.secondary_muscles,
                                           'tracking_type', e.tracking_type,
                                           'uses_bodyweight', e.uses_bodyweight,
                                           'custom', e.user_id is not null)
                 from public.exercises e where e.id = v_id),
    'records', (select jsonb_strip_nulls(jsonb_build_object(
                  'heaviest_load_kg', r.heaviest_load_kg, 'heaviest_load_date', r.heaviest_load_date,
                  'best_e1rm_kg', r.best_e1rm_kg, 'best_e1rm_date', r.best_e1rm_date,
                  'most_reps', r.most_reps, 'most_reps_date', r.most_reps_date))
                from public.personal_records r where r.exercise_id = v_id),
    'best_reps_at_load', coalesce((
      select jsonb_agg(jsonb_build_object('load_kg', rr.load_kg, 'reps', rr.best_reps) order by rr.load_kg desc)
      from (select * from public.rep_records r where r.exercise_id = v_id order by r.load_kg desc limit 12) rr),
      '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'date', h.workout_date, 'workout', h.workout_name, 'sets', h.sets_summary,
               'top_load_kg', h.top_load_kg, 'best_e1rm_kg', h.best_e1rm_kg, 'avg_rpe', h.avg_rpe))
             order by h.started_at desc)
      from (select * from public.exercise_history h where h.exercise_id = v_id
            order by h.started_at desc limit v_lim) h), '[]'::jsonb)
  );
end $$;

-- Exercises the caller can use (built-in + their own), optionally only those a gym has.
create or replace function public.mcp_list_exercises(
  p_search text default null, p_muscle text default null, p_gym text default null, p_limit integer default 80
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := public.mcp_user();
  v_gym uuid;
  v_lim integer := least(greatest(coalesce(p_limit, 80), 1), 200);
begin
  if nullif(trim(p_gym), '') is not null then
    v_gym := public.mcp_resolve_gym(p_gym);
    if v_gym is null then
      raise exception '%', public.mcp_gym_not_found(p_gym);
    end if;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', x.id, 'name', x.name, 'equipment', x.equipment, 'primary_muscle', x.primary_muscle,
             'secondary_muscles', case when cardinality(x.secondary_muscles) > 0 then x.secondary_muscles end,
             'tracking_type', x.tracking_type, 'uses_bodyweight', nullif(x.uses_bodyweight, false),
             'custom', nullif(x.user_id is not null, false),
             'times_done', x.n, 'last_done', x.last_done))
           order by x.n desc, x.name)
    from (
      select e.*, coalesce(h.n, 0) as n, h.last_done
      from public.exercises e
      left join lateral (
        select count(distinct we.workout_id) as n, max(w.started_at)::date as last_done
        from public.workout_exercises we
        join public.workouts w on w.id = we.workout_id and w.deleted_at is null
        where we.exercise_id = e.id and we.deleted_at is null
      ) h on true
      where e.deleted_at is null and not e.archived
        and (nullif(trim(p_search), '') is null or e.name ilike '%' || trim(p_search) || '%')
        and (nullif(trim(p_muscle), '') is null
             or e.primary_muscle::text = lower(trim(p_muscle))
             or lower(trim(p_muscle)) = any (e.secondary_muscles::text[]))
        and (v_gym is null or exists (select 1 from public.gym_exercises ge
                                      where ge.gym_id = v_gym and ge.exercise_id = e.id
                                        and ge.deleted_at is null))
      order by coalesce(h.n, 0) desc, e.name
      limit v_lim
    ) x), '[]'::jsonb);
end $$;

-- The caller's gyms and the exercises each one has.
create or replace function public.mcp_list_gyms() returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := public.mcp_user();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'name', g.name, 'notes', g.notes,
             'exercises', coalesce((
               select jsonb_agg(jsonb_build_object('name', e.name, 'equipment', e.equipment,
                                                   'primary_muscle', e.primary_muscle)
                                order by e.primary_muscle, e.name)
               from public.gym_exercises ge join public.exercises e on e.id = ge.exercise_id
               where ge.gym_id = g.id and ge.deleted_at is null and e.deleted_at is null), '[]'::jsonb))
           order by g.sort_order, g.name)
    from public.gyms g where g.deleted_at is null), '[]'::jsonb);
end $$;

-- Planned sessions from a date on (default: today in the caller's time zone).
create or replace function public.mcp_list_planned_sessions(
  p_from date default null, p_include_finished boolean default false
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid  uuid := public.mcp_user();
  v_from date := coalesce(p_from, (now() at time zone public.mcp_tz())::date);
begin
  return coalesce((
    select jsonb_agg(public.mcp_planned_session_json(s.id) order by s.planned_date, s.created_at)
    from (select * from public.planned_sessions s
          where s.deleted_at is null and s.planned_date >= v_from
            and (p_include_finished or s.status = 'planned')
          order by s.planned_date, s.created_at limit 30) s), '[]'::jsonb);
end $$;

-- Create one planned session with its exercises and target sets, all in one transaction.
-- p_plan: {planned_date, name, reasoning, gym?, exercises: [{exercise, notes?, rest_seconds?,
--          superset_group?, sets: [{set_type?, reps_min?, reps_max?, weight_kg?, seconds?, rpe?}]}]}
create or replace function public.mcp_create_planned_session(p_plan jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_uid      uuid := public.mcp_user();
  v_session  uuid := gen_random_uuid();
  v_date     date;
  v_name     text := nullif(trim(p_plan ->> 'name'), '');
  v_gym      uuid;
  v_ex       jsonb;
  v_set      jsonb;
  v_ex_id    uuid;
  v_pe       uuid;
  v_pos      integer := 0;
  v_spos     integer;
  v_unknown  text[] := '{}';
  v_missing  text[] := '{}';
  v_type     text;
  v_min      integer;
  v_max      integer;
  v_rpe      numeric;
begin
  if p_plan is null or jsonb_typeof(p_plan) <> 'object' then
    raise exception 'plan must be an object';
  end if;
  begin
    v_date := (p_plan ->> 'planned_date')::date;
  exception when others then
    raise exception 'planned_date must be a date like 2026-12-24';
  end;
  if v_date is null then raise exception 'planned_date is required (YYYY-MM-DD)'; end if;
  if v_name is null then raise exception 'name is required'; end if;
  if jsonb_typeof(p_plan -> 'exercises') is distinct from 'array'
     or jsonb_array_length(p_plan -> 'exercises') = 0 then
    raise exception 'exercises must be a non-empty list';
  end if;
  if jsonb_array_length(p_plan -> 'exercises') > 15 then
    raise exception 'at most 15 exercises per session';
  end if;

  if nullif(trim(p_plan ->> 'gym'), '') is not null then
    v_gym := public.mcp_resolve_gym(p_plan ->> 'gym');
    if v_gym is null then raise exception '%', public.mcp_gym_not_found(p_plan ->> 'gym'); end if;
  end if;

  -- Check every exercise before writing anything.
  for v_ex in select value from jsonb_array_elements(p_plan -> 'exercises') loop
    v_ex_id := public.mcp_resolve_exercise(v_ex ->> 'exercise');
    if v_ex_id is null then
      v_unknown := v_unknown || coalesce(v_ex ->> 'exercise', '(missing name)');
    elsif v_gym is not null and not exists (
      select 1 from public.gym_exercises ge
      where ge.gym_id = v_gym and ge.exercise_id = v_ex_id and ge.deleted_at is null) then
      v_missing := v_missing || (v_ex ->> 'exercise');
    end if;
    if jsonb_typeof(v_ex -> 'sets') is distinct from 'array' or jsonb_array_length(v_ex -> 'sets') = 0 then
      raise exception 'exercise "%" needs at least one set', v_ex ->> 'exercise';
    end if;
    if jsonb_array_length(v_ex -> 'sets') > 12 then
      raise exception 'exercise "%" has more than 12 sets', v_ex ->> 'exercise';
    end if;
  end loop;
  if cardinality(v_unknown) > 0 then
    raise exception 'Unknown exercise name(s): %. Use list_exercises to get exact names.',
      array_to_string(v_unknown, ', ');
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Not available at that gym: %. Use list_exercises with the gym to see what it has.',
      array_to_string(v_missing, ', ');
  end if;

  insert into public.planned_sessions (id, user_id, planned_date, name, created_by, reasoning)
  values (v_session, v_uid, v_date, v_name, 'claude', nullif(trim(p_plan ->> 'reasoning'), ''));

  for v_ex in select value from jsonb_array_elements(p_plan -> 'exercises') loop
    v_pos := v_pos + 1;
    v_pe := gen_random_uuid();
    insert into public.planned_exercises (id, user_id, planned_session_id, exercise_id, position,
                                          superset_group, rest_seconds_override, notes)
    values (v_pe, v_uid, v_session, public.mcp_resolve_exercise(v_ex ->> 'exercise'), v_pos,
            (v_ex ->> 'superset_group')::integer, (v_ex ->> 'rest_seconds')::integer,
            nullif(trim(v_ex ->> 'notes'), ''));

    v_spos := 0;
    for v_set in select value from jsonb_array_elements(v_ex -> 'sets') loop
      v_spos := v_spos + 1;
      v_type := replace(replace(lower(coalesce(nullif(trim(v_set ->> 'set_type'), ''), 'normal')), '-', ''), '_', '');
      if v_type not in ('warmup', 'normal', 'drop', 'failure') then
        raise exception 'set_type must be warmup, normal, drop or failure (got "%")', v_set ->> 'set_type';
      end if;
      v_min := (v_set ->> 'reps_min')::integer;
      v_max := coalesce((v_set ->> 'reps_max')::integer, v_min);
      v_min := coalesce(v_min, v_max);
      if v_min > v_max then
        raise exception 'reps_min is above reps_max for "%"', v_ex ->> 'exercise';
      end if;
      v_rpe := (v_set ->> 'rpe')::numeric;
      if v_rpe is not null and (v_rpe < 1 or v_rpe > 10) then
        raise exception 'rpe must be between 1 and 10';
      end if;
      insert into public.planned_sets (user_id, planned_exercise_id, position, set_type,
                                       target_reps_min, target_reps_max, target_weight_kg,
                                       target_seconds, target_rpe)
      values (v_uid, v_pe, v_spos, v_type::public.set_type, v_min, v_max,
              (v_set ->> 'weight_kg')::numeric, (v_set ->> 'seconds')::integer, v_rpe);
    end loop;
  end loop;

  return public.mcp_planned_session_json(v_session);
end $$;

-- Remove a plan that hasn't been started (soft delete, so the app drops it on its next sync).
create or replace function public.mcp_delete_planned_session(p_id uuid) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_uid  uuid := public.mcp_user();
  v_name text;
  v_date date;
begin
  update public.planned_sessions s set deleted_at = now()
  where s.id = p_id and s.deleted_at is null and s.status = 'planned'
    and not exists (select 1 from public.workouts w where w.planned_session_id = s.id and w.deleted_at is null)
  returning s.name, s.planned_date into v_name, v_date;
  if v_name is null then
    raise exception 'No plan with that id that is still waiting to be done (started or finished plans stay).';
  end if;
  update public.planned_sets st set deleted_at = now()
  from public.planned_exercises pe
  where st.planned_exercise_id = pe.id and pe.planned_session_id = p_id and st.deleted_at is null;
  update public.planned_exercises pe set deleted_at = now()
  where pe.planned_session_id = p_id and pe.deleted_at is null;
  return jsonb_build_object('deleted', true, 'id', p_id, 'name', v_name, 'planned_date', v_date);
end $$;

-- Only signed-in users can call these; RLS does the rest.
do $$
declare f text;
begin
  foreach f in array array[
    'public.mcp_user()', 'public.mcp_tz()', 'public.mcp_resolve_exercise(text)',
    'public.mcp_resolve_gym(text)', 'public.mcp_gym_not_found(text)',
    'public.mcp_planned_session_json(uuid)', 'public.mcp_training_overview(integer)',
    'public.mcp_exercise_history(text, integer)', 'public.mcp_list_exercises(text, text, text, integer)',
    'public.mcp_list_gyms()', 'public.mcp_list_planned_sessions(date, boolean)',
    'public.mcp_create_planned_session(jsonb)', 'public.mcp_delete_planned_session(uuid)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
