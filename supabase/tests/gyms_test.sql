-- Gyms: each user sees only their own gyms; Claude can read them but not change them.
begin;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000c2');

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

-- ---------- user C1 sets up a gym in the app ----------
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);

insert into public.gyms (id, name) values ('30000000-0000-0000-0000-000000000001', 'Office');
insert into public.gym_exercises (gym_id, exercise_id)
  select '30000000-0000-0000-0000-000000000001', id from public.exercises
  where name in ('Bench Press (Barbell)', 'Pull Up');
select pg_temp.expect((select count(*) from public.gym_exercises) = 2, 'app adds exercises to its gym');
select pg_temp.expect_error(
  $$insert into public.gym_exercises (gym_id, exercise_id)
    select '30000000-0000-0000-0000-000000000001', id from public.exercises where name = 'Pull Up'$$,
  'same exercise twice in one gym');
update public.gym_exercises set deleted_at = now()
  where exercise_id = (select id from public.exercises where name = 'Pull Up');
insert into public.gym_exercises (gym_id, exercise_id)
  select '30000000-0000-0000-0000-000000000001', id from public.exercises where name = 'Pull Up';
select pg_temp.expect((select count(*) from public.gym_exercises where deleted_at is null) = 2,
                      'removed exercise can be added again');

-- ---------- user C2 can't see or use C1's gym ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', true);
select pg_temp.expect((select count(*) from public.gyms) = 0, 'other user sees no gyms');
select pg_temp.expect((select count(*) from public.gym_exercises) = 0, 'other user sees no gym exercises');
select pg_temp.expect_error(
  $$insert into public.gym_exercises (gym_id, exercise_id)
    select '30000000-0000-0000-0000-000000000001', id from public.exercises where name = 'Squat (Barbell)'$$,
  'other user cannot add to someone else''s gym');

-- ---------- Claude reads the owner's gyms, writes nothing ----------
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('gympal.owner_id', '00000000-0000-0000-0000-0000000000c1', true);
set local role claude_agent;
select pg_temp.expect((select count(*) from public.gyms where name = 'Office') = 1, 'Claude sees the Office gym');
select pg_temp.expect((select count(*) from public.gym_exercises where deleted_at is null) = 2, 'Claude sees the gym''s exercises');
select pg_temp.expect_error($$insert into public.gyms (name) values ('Home')$$, 'Claude cannot add gyms');
select pg_temp.expect_error($$update public.gym_exercises set deleted_at = now()$$, 'Claude cannot change gym exercises');

reset role;
set local role anon;
select pg_temp.expect_error($$select * from public.gyms$$, 'anon cannot read gyms');
reset role;
do $$ begin raise notice 'ALL GYM TESTS PASSED'; end $$;
rollback;
