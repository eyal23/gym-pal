-- Plain-SQL checks for RLS, the Claude role and the stats views.
-- Run against a scratch database after migrations:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/permissions_test.sql
-- Raises an exception on the first failure; prints "ALL PERMISSION TESTS PASSED" at the end.
begin;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b');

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

grant execute on all functions in schema pg_temp to authenticated, claude_agent;

-- ---------- user A logs a workout through the app ----------
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);

insert into public.profile (timezone) values ('Asia/Jerusalem');
insert into public.body_weights (measured_on, weight_kg) values ('2026-12-01', 80);
insert into public.workouts (id, name, started_at, finished_at)
  values ('10000000-0000-0000-0000-000000000001', 'Push', '2026-12-15 08:00+00', '2026-12-15 09:00+00');
insert into public.workout_exercises (id, workout_id, exercise_id, position)
  select '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', id, 1
  from public.exercises where name = 'Bench Press (Barbell)';
insert into public.workout_exercises (id, workout_id, exercise_id, position)
  select '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', id, 2
  from public.exercises where name = 'Chest Dip';
insert into public.sets (workout_exercise_id, position, set_type, weight_kg, reps, completed_at) values
  ('20000000-0000-0000-0000-000000000001', 1, 'warmup', 60, 8, now()),
  ('20000000-0000-0000-0000-000000000001', 2, 'normal', 100, 5, now()),
  ('20000000-0000-0000-0000-000000000001', 3, 'normal', 100, 4, now()),
  ('20000000-0000-0000-0000-000000000001', 4, 'normal', 100, 5, null),      -- not completed
  ('20000000-0000-0000-0000-000000000002', 1, 'normal', 20, 8, now());      -- +20 kg dip

select pg_temp.expect((select count(*) from public.exercises) >= 100, 'app sees built-in exercises');
update public.exercises set notes = 'x' where name = 'Bench Press (Barbell)';
select pg_temp.expect((select notes from public.exercises where name = 'Bench Press (Barbell)') is null,
                      'app cannot edit built-in exercises');
select pg_temp.expect((select count(*) from public.set_facts) = 3, 'set_facts skips warm-ups and unticked sets');
select pg_temp.expect((select load_kg from public.set_facts where exercise_name = 'Chest Dip') = 100,
                      'dip load = body weight 80 + 20 added');
select pg_temp.expect((select best_e1rm_kg from public.personal_records where exercise_name = 'Bench Press (Barbell)') = 116.67,
                      'bench e1RM = 100 x (1 + 5/30)');
select pg_temp.expect((select sets_summary from public.exercise_history where exercise_name = 'Chest Dip') = 'BW+20kg×8',
                      'bodyweight move summary');
select pg_temp.expect((select sets from public.weekly_muscle_volume where muscle = 'chest') = 3,
                      'chest weekly sets = 2 bench + 1 dip');
select pg_temp.expect((select sets from public.weekly_muscle_volume where muscle = 'triceps') = 1.5,
                      'triceps weekly sets = 3 x 0.5');
select pg_temp.expect((select sets_summary from public.exercise_history where exercise_name = 'Bench Press (Barbell)')
                      = '100kg×5, 100kg×4', 'readable set summary');

-- ---------- user B sees none of it ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
select pg_temp.expect((select count(*) from public.workouts) = 0, 'user B cannot see user A workouts');
select pg_temp.expect_error($$insert into public.workouts (user_id, name, started_at)
                              values ('00000000-0000-0000-0000-00000000000a', 'x', now())$$,
                            'user B cannot write rows for user A');

-- ---------- Claude, pinned to user A ----------
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('gympal.owner_id', '00000000-0000-0000-0000-00000000000a', true);
set local role claude_agent;

select pg_temp.expect((select count(*) from public.exercise_history) = 2, 'Claude reads exercise history');
select pg_temp.expect((select count(*) from public.sets) = 5, 'Claude reads raw sets');

insert into public.planned_sessions (id, planned_date, name, reasoning)
  values ('30000000-0000-0000-0000-000000000001', '2026-12-18', 'Push', '+2.5 kg on bench, 5,4 last time');
select pg_temp.expect((select created_by from public.planned_sessions) = 'claude', 'plan is stamped created_by claude');
select pg_temp.expect((select user_id from public.planned_sessions) = '00000000-0000-0000-0000-00000000000a',
                      'plan is owned by user A without passing user_id');
insert into public.planned_exercises (id, planned_session_id, exercise_id, position)
  select '40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', id, 1
  from public.exercises where name = 'Bench Press (Barbell)';
insert into public.planned_sets (planned_exercise_id, position, target_reps_min, target_reps_max, target_weight_kg)
  values ('40000000-0000-0000-0000-000000000001', 1, 4, 6, 102.5);
insert into public.routines (name) values ('Push A');
select pg_temp.expect((select updated_by from public.routines) = 'claude', 'routine edit stamped by claude');
insert into public.exercises (name, primary_muscle) values ('Landmine Press', 'front_delts');
select pg_temp.expect((select created_by from public.exercises where name = 'Landmine Press') = 'claude',
                      'Claude adds a custom exercise');

select pg_temp.expect_error($$insert into public.workouts (name, started_at) values ('fake', now())$$,
                            'Claude cannot log workouts');
select pg_temp.expect_error($$update public.sets set reps = 99$$, 'Claude cannot edit sets');
select pg_temp.expect_error($$delete from public.planned_sessions$$, 'Claude cannot hard-delete plans');
select pg_temp.expect_error($$delete from public.workouts$$, 'Claude cannot delete workouts');
select pg_temp.expect_error($$insert into public.body_weights (measured_on, weight_kg) values (current_date, 1)$$,
                            'Claude cannot write body weight');
select pg_temp.expect_error($$update public.profile set goal = 'x'$$, 'Claude cannot edit profile');
select pg_temp.expect_error($$insert into public.planned_sessions (user_id, planned_date, name)
                              values ('00000000-0000-0000-0000-00000000000b', current_date, 'x')$$,
                            'Claude cannot write for another user');
update public.exercises set notes = 'hacked' where name = 'Bench Press (Barbell)';
reset role;
select pg_temp.expect((select notes from public.exercises where name = 'Bench Press (Barbell)') is null,
                      'Claude cannot edit built-in exercises');

-- ---------- anon gets nothing ----------
set local role anon;
select pg_temp.expect_error($$select * from public.workouts$$, 'anon cannot read workouts');
select pg_temp.expect_error($$select * from public.exercise_history$$, 'anon cannot read views');
reset role;

do $$ begin raise notice 'ALL PERMISSION TESTS PASSED'; end $$;
rollback;
