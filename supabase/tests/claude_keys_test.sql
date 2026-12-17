-- The app can never read or set a user's Anthropic key; only the Edge Function (service_role) can.
begin;
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');
insert into public.ai_settings (user_id, vault_secret_id, key_last4) values
  ('00000000-0000-0000-0000-0000000000c1', gen_random_uuid(), 'AAAA'),
  ('00000000-0000-0000-0000-0000000000c2', gen_random_uuid(), 'BBBB');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
do $$ begin
  if (select count(*) from public.ai_settings) <> 1 then raise exception 'FAIL: user sees other users key rows'; end if;
  raise notice 'ok: user sees only their own key status';
  begin perform public.get_anthropic_key('00000000-0000-0000-0000-0000000000c1');
        raise exception 'FAIL: app could call get_anthropic_key';
  exception when insufficient_privilege then raise notice 'ok (blocked): app cannot read a key'; end;
  begin perform public.set_anthropic_key('00000000-0000-0000-0000-0000000000c1', 'x');
        raise exception 'FAIL: app could call set_anthropic_key';
  exception when insufficient_privilege then raise notice 'ok (blocked): app cannot set a key directly'; end;
  begin insert into public.ai_settings values ('00000000-0000-0000-0000-0000000000c1', gen_random_uuid(), 'CCCC');
        raise exception 'FAIL: app could write ai_settings';
  exception when insufficient_privilege then raise notice 'ok (blocked): app cannot write key rows'; end;
end $$;
reset role;
do $$ begin raise notice 'ALL KEY TESTS PASSED'; end $$;
rollback;
