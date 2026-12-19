-- Claude connector: someone signed in through the connector (an OAuth token with a client_id)
-- reads only their own data, can add and remove plans, and can never change logged workouts,
-- body weight, profile, gyms, exercises or routines. App sessions keep full access.
begin;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000d2');

create or replace function pg_temp.expect_error(sql text, label text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    raise notice 'ok (blocked): %', label;
    return;
  end;
  raise exception 'FAIL: expected an error for %', label;
end $$;

create or replace function pg_temp.expect(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

-- Sign in as a user, in the app (no client_id) or through the connector (client_id).
create or replace function pg_temp.as_user(u text, connector boolean) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, true);
  perform set_config('request.jwt.claims',
    case when connector then json_build_object('sub', u, 'role', 'authenticated', 'client_id', 'claude-test')::text
         else json_build_object('sub', u, 'role', 'authenticated')::text end, true);
end $$;

grant execute on all functions in schema pg_temp to authenticated;
set local role authenticated;

-- ---------- In the app, D1 and D2 each log a workout and set up a gym ----------
do $$
declare u text; bench uuid; pull uuid;
begin
  select id into bench from public.exercises where name = 'Bench Press (Barbell)' and user_id is null;
  select id into pull  from public.exercises where name = 'Pull Up' and user_id is null;
  foreach u in array array['00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d2'] loop
    perform pg_temp.as_user(u, false);
    insert into public.profile (timezone, goal, days_per_week, session_minutes) values ('Asia/Jerusalem', 'strength', 3, 75);
    insert into public.body_weights (measured_on, weight_kg) values (current_date - 3, 80);
    insert into public.exercises (name, equipment, primary_muscle) values ('Secret Press ' || right(u, 2), 'machine', 'chest');
    with w as (insert into public.workouts (name, started_at, finished_at)
               values ('Push', now() - interval '2 days', now() - interval '2 days' + interval '1 hour') returning id),
         we as (insert into public.workout_exercises (workout_id, exercise_id, position) select id, bench, 1 from w returning id)
    insert into public.sets (workout_exercise_id, position, weight_kg, reps, completed_at)
      select id, g, 100, 5, now() from we, generate_series(1, 3) g;
    insert into public.gyms (name) values ('Office');
    insert into public.gym_exercises (gym_id, exercise_id)
      select g.id, e from public.gyms g, unnest(array[bench, pull]) e where g.name = 'Office';
  end loop;
end $$;

-- ---------- D1 through the connector ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1', true);
select pg_temp.expect(public.is_oauth_client(), 'connector token is recognised');

select pg_temp.expect(
  (public.mcp_training_overview(28) -> 'workouts_logged' ->> 'total')::int = 1
  and jsonb_array_length(public.mcp_training_overview(28) -> 'recent_workouts') = 1
  and public.mcp_training_overview(28) #>> '{recent_workouts,0,exercises,0,sets}' = '100kg×5, 100kg×5, 100kg×5'
  and public.mcp_training_overview(28) #>> '{profile,goal}' = 'strength'
  and (public.mcp_training_overview(28) #>> '{profile,session_minutes}')::int = 75,
  'overview shows own workout, sets and profile');
select pg_temp.expect(
  (public.mcp_exercise_history('bench press (barbell)', 5) #>> '{records,heaviest_load_kg}')::numeric = 100
  and jsonb_array_length(public.mcp_exercise_history('Bench Press (Barbell)', 5) -> 'sessions') = 1,
  'exercise history by name (any case) with records');
select pg_temp.expect(public.mcp_exercise_history('Bench', 5) ? 'close_matches',
  'unknown exercise name returns close matches');
select pg_temp.expect(
  jsonb_array_length(public.mcp_list_exercises(null, null, 'office', 50)) = 2,
  'list exercises at a gym');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.mcp_list_exercises('Secret Press', null, null, 50))) = 1
  and public.mcp_list_exercises('Secret Press', null, null, 50) #>> '{0,name}' = 'Secret Press d1',
  'sees only own custom exercise');
select pg_temp.expect(jsonb_array_length(public.mcp_list_gyms()) = 1
  and jsonb_array_length(public.mcp_list_gyms() #> '{0,exercises}') = 2, 'lists own gym and its exercises');

-- Create a plan.
create temp table plan_out on commit drop as
select public.mcp_create_planned_session($j${
  "planned_date": "2030-01-07", "name": "Upper A", "reasoning": "Bench went 3x5 at 100, add 2.5.",
  "gym": "Office",
  "exercises": [
    {"exercise": "bench press (barbell)", "rest_seconds": 180, "sets": [
      {"set_type": "warm-up", "reps_min": 8, "weight_kg": 60},
      {"reps_min": 3, "reps_max": 5, "weight_kg": 102.5, "rpe": 8},
      {"set_type": "failure", "reps_min": 6, "reps_max": 10, "weight_kg": 80}]},
    {"exercise": "Pull Up", "superset_group": 1, "notes": "slow negatives", "sets": [
      {"reps_min": 6, "reps_max": 8}, {"set_type": "drop", "reps_min": 8, "reps_max": 12}]}
  ]}$j$::jsonb) as j;
grant select on plan_out to authenticated;

select pg_temp.expect((select j ->> 'created_by' from plan_out) = 'claude', 'plan stamped created_by claude');
select pg_temp.expect((select user_id from public.planned_sessions where name = 'Upper A')
                      = '00000000-0000-0000-0000-0000000000d1', 'plan owned by the signed-in user');
select pg_temp.expect((select count(*) from public.planned_sets) = 5
  and (select string_agg(set_type::text, ',' order by st.position) from public.planned_sets st
       join public.planned_exercises pe on pe.id = st.planned_exercise_id where pe.position = 1) = 'warmup,normal,failure',
  'exercises and sets written with set types in order');
select pg_temp.expect((select target_reps_max from public.planned_sets where target_weight_kg = 60) = 8,
  'single rep target fills both ends of the range');
select pg_temp.expect(jsonb_array_length(public.mcp_list_planned_sessions('2030-01-01', false)) = 1,
  'list planned sessions');

select pg_temp.expect_error($$select public.mcp_create_planned_session('{"planned_date":"2030-01-08","name":"X","exercises":[{"exercise":"Secret Press d2","sets":[{"reps_min":5}]}]}')$$,
  'cannot plan with another user''s custom exercise');
select pg_temp.expect_error($$select public.mcp_create_planned_session('{"planned_date":"2030-01-08","name":"X","gym":"Office","exercises":[{"exercise":"Squat (Barbell)","sets":[{"reps_min":5}]}]}')$$,
  'gym check refuses an exercise the gym lacks');
select pg_temp.expect_error($$select public.mcp_create_planned_session('{"planned_date":"2030-01-08","name":"X","exercises":[{"exercise":"Pull Up","sets":[{"reps_min":9,"reps_max":5}]}]}')$$,
  'reps_min above reps_max refused');
select pg_temp.expect((select count(*) from public.planned_sessions) = 1, 'a refused plan writes nothing');

-- Logged data is read-only through the connector.
select pg_temp.expect_error($$insert into public.workouts (name, started_at) values ('Fake', now())$$, 'connector cannot log workouts');
select pg_temp.expect_error($$insert into public.body_weights (measured_on, weight_kg) values (current_date, 70)$$, 'connector cannot add body weight');
select pg_temp.expect_error($$insert into public.gyms (name) values ('Home')$$, 'connector cannot add gyms');
select pg_temp.expect_error($$insert into public.exercises (name, primary_muscle) values ('New', 'chest')$$, 'connector cannot add exercises');
update public.sets set reps = 99;
select pg_temp.expect((select count(*) from public.sets where reps = 99) = 0, 'connector cannot edit sets');
update public.workouts set name = 'Hacked';
select pg_temp.expect((select count(*) from public.workouts where name = 'Hacked') = 0, 'connector cannot rename workouts');
update public.profile set goal = 'x', session_minutes = 30;
select pg_temp.expect((select goal from public.profile) = 'strength' and (select session_minutes from public.profile) = 75,
  'connector cannot edit profile');
delete from public.sets;
delete from public.workouts;
select pg_temp.expect((select count(*) from public.sets) = 3, 'connector cannot delete sets or workouts');
delete from public.planned_sets;
select pg_temp.expect((select count(*) from public.planned_sets) = 5, 'connector cannot hard-delete plans');

-- Remove the plan (soft delete, children too).
select pg_temp.expect((public.mcp_delete_planned_session((select (j ->> 'id')::uuid from plan_out)) ->> 'deleted')::boolean,
  'delete own plan');
select pg_temp.expect((select count(*) from public.planned_sets where deleted_at is null) = 0
  and jsonb_array_length(public.mcp_list_planned_sessions('2030-01-01', true)) = 0, 'plan and its sets soft-deleted');

-- ---------- D2 through the connector sees nothing of D1 ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2', true);
select pg_temp.expect((public.mcp_training_overview(28) -> 'workouts_logged' ->> 'total')::int = 1,
  'other user sees only their own workout count');
select pg_temp.expect((select count(*) from public.planned_sessions) = 0, 'other user sees no plans of D1');
select pg_temp.expect_error($$select public.mcp_delete_planned_session((select id from public.planned_sessions limit 1))$$,
  'other user cannot delete D1''s plan');

-- ---------- Not signed in ----------
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);
select pg_temp.expect_error($$select public.mcp_training_overview(28)$$, 'functions refuse a caller who is not signed in');

-- ---------- The app (no client_id) keeps full access ----------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1', false);
update public.workouts set name = 'Push day';
select pg_temp.expect((select name from public.workouts) = 'Push day', 'app can still edit its workouts');
insert into public.body_weights (measured_on, weight_kg) values (current_date, 79.5);
select pg_temp.expect((select count(*) from public.body_weights) = 2, 'app can still log body weight');

reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin raise notice 'ALL CONNECTOR TESTS PASSED'; end $$;
rollback;
