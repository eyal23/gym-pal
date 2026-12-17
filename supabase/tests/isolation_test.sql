-- Two accounts on one project: every row a new user writes lands under their own id,
-- and neither account can see or touch the other's data in any table or stats view.
begin;
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b1');

create or replace function pg_temp.expect(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;

-- Each user writes one of everything WITHOUT naming user_id, like the app's server defaults would.
do $$
declare u text; ex uuid;
begin
  foreach u in array array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000b1'] loop
    perform set_config('request.jwt.claim.sub', u, true);
    select id into ex from public.exercises where user_id is null limit 1;
    insert into public.profile (timezone) values ('UTC');
    insert into public.body_weights (measured_on, weight_kg) values (current_date, 70);
    insert into public.exercises (name, equipment, primary_muscle, tracking_type) values ('Custom ' || u, 'other', 'chest', 'weight_reps');
    with w as (insert into public.workouts (name, started_at, finished_at) values ('W', now() - interval '1 hour', now()) returning id),
         we as (insert into public.workout_exercises (workout_id, exercise_id, position) select id, ex, 1 from w returning id)
    insert into public.sets (workout_exercise_id, position, weight_kg, reps, completed_at) select id, 1, 50, 5, now() from we;
    with r as (insert into public.routines (name) values ('R') returning id),
         re as (insert into public.routine_exercises (routine_id, exercise_id, position) select id, ex, 1 from r returning id)
    insert into public.routine_sets (routine_exercise_id, position) select id, 1 from re;
    with p as (insert into public.planned_sessions (planned_date, name) values (current_date, 'P') returning id),
         pe as (insert into public.planned_exercises (planned_session_id, exercise_id, position) select id, ex, 1 from p returning id)
    insert into public.planned_sets (planned_exercise_id, position) select id, 1 from pe;
  end loop;
end $$;

-- Each user sees exactly their own row in every table, stamped with their own id.
do $$
declare u text; t text; n int; mine int;
begin
  foreach u in array array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000b1'] loop
    perform set_config('request.jwt.claim.sub', u, true);
    foreach t in array array['profile','body_weights','workouts','workout_exercises','sets','routines',
                             'routine_exercises','routine_sets','planned_sessions','planned_exercises','planned_sets'] loop
      execute format('select count(*), count(*) filter (where user_id = %L) from public.%I', u, t) into n, mine;
      perform pg_temp.expect(n = 1 and mine = 1, format('%s sees only own %s (stored under own id)', right(u, 2), t));
    end loop;
    perform pg_temp.expect((select count(*) from public.exercises where user_id is not null) = 1, right(u,2) || ' sees only own custom exercise');
    perform pg_temp.expect((select count(*) from public.exercise_history) = 1, right(u,2) || ' history view shows only own sets');
    perform pg_temp.expect((select count(*) from public.personal_records) <= 1, right(u,2) || ' records view shows only own');
  end loop;
end $$;

-- B cannot change or delete A's rows, nor write rows stamped with A's id.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
do $$
declare n int;
begin
  update public.workouts set name = 'hacked' where user_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count; perform pg_temp.expect(n = 0, 'B cannot edit A workouts');
  delete from public.sets where user_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count; perform pg_temp.expect(n = 0, 'B cannot delete A sets');
  begin
    insert into public.planned_sessions (user_id, planned_date, name) values ('00000000-0000-0000-0000-0000000000a1', current_date, 'x');
    raise exception 'FAIL: B wrote a plan into A account';
  exception when insufficient_privilege then perform pg_temp.expect(true, 'B cannot write plans into A account');
  end;
end $$;

-- Signed-out requests see nothing.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$ begin
  if (select count(*) from public.workouts) <> 0 then raise exception 'FAIL: anon sees workouts'; end if;
exception when insufficient_privilege then null;
end $$;
reset role;
select 'ALL ISOLATION TESTS PASSED';
rollback;
