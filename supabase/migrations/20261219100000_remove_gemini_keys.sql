-- In-app workout generation (Gemini) was removed; Claude now writes plans directly.
-- Erase every stored AI key and the functions/table that held them.
-- The 'gemini' value of public.author stays: Postgres can't drop enum values,
-- and older plans may still carry it.

do $$
begin
  if to_regclass('vault.secrets') is not null then  -- absent in the local test stub
    delete from vault.secrets
    where id in (select vault_secret_id from public.ai_settings)
       or name like 'ai\_key\_%' or name like 'anthropic\_key\_%';
  end if;
end $$;

drop function if exists public.set_ai_key(uuid, text);
drop function if exists public.get_ai_key(uuid);
drop function if exists public.delete_ai_key(uuid);
drop table if exists public.ai_settings;
