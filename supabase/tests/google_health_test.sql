-- Google Health: tokens are server-only; the app may read only its own export rows.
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

grant execute on all functions in schema pg_temp to authenticated, claude_agent, anon, service_role;

-- ---------- the Edge Function (service_role) writes ----------
set local role service_role;
insert into public.google_health_links (user_id, refresh_token_enc) values ('00000000-0000-0000-0000-0000000000d1', 'sealed');
insert into public.google_health_oauth_states (state, user_id, code_verifier) values ('s1', '00000000-0000-0000-0000-0000000000d1', 'v');
insert into public.google_health_exports (workout_id, user_id, data_point_name) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'users/me/dataTypes/exercise/dataPoints/gympal-x'),
  ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', 'users/me/dataTypes/exercise/dataPoints/gympal-y');
select pg_temp.expect((select count(*) from public.google_health_links) = 1, 'service role stores tokens');
reset role;

-- ---------- the app ----------
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true);
select pg_temp.expect_error('select * from public.google_health_links', 'app cannot read Google tokens');
select pg_temp.expect_error('select * from public.google_health_oauth_states', 'app cannot read sign-in states');
select pg_temp.expect((select count(*) from public.google_health_exports) = 1, 'app sees only its own exports');
select pg_temp.expect_error($$update public.google_health_exports set data_point_name = 'x'$$, 'app cannot change exports');
reset role;

-- ---------- Claude and anon ----------
set local role claude_agent;
select set_config('gympal.owner_id', '00000000-0000-0000-0000-0000000000d1', true);
select pg_temp.expect_error('select * from public.google_health_links', 'Claude cannot read Google tokens');
select pg_temp.expect_error('select * from public.google_health_exports', 'Claude cannot read exports');
reset role;
set local role anon;
select pg_temp.expect_error('select * from public.google_health_links', 'anon cannot read Google tokens');
reset role;

do $$ begin raise notice 'ALL GOOGLE HEALTH TESTS PASSED'; end $$;
rollback;
