-- Bring-your-own Anthropic API key, one per user, for the in-app "Generate workout" button.
--
-- The key itself lives in Supabase Vault (encrypted at rest). The app never reads it back:
--   * public.ai_settings holds only the vault secret id and the last 4 characters, and the app
--     may read its own row (to show "Key ending in ...").
--   * The set/get/delete functions are callable by service_role only, i.e. by the
--     generate-workout Edge Function after it has verified the user's session.

create table public.ai_settings (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  vault_secret_id  uuid not null,
  key_last4        text not null,
  updated_at       timestamptz not null default now()
);

alter table public.ai_settings enable row level security;
alter table public.ai_settings force row level security;
revoke all on public.ai_settings from anon, authenticated;
grant select on public.ai_settings to authenticated;
create policy ai_settings_read_own on public.ai_settings for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.set_anthropic_key(p_user uuid, p_key text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_last4 text := right(p_key, 4);
begin
  select vault_secret_id into v_id from public.ai_settings where user_id = p_user;
  if v_id is null then
    v_id := vault.create_secret(p_key, 'anthropic_key_' || p_user::text, 'Gym Pal: user''s Anthropic API key');
    insert into public.ai_settings (user_id, vault_secret_id, key_last4) values (p_user, v_id, v_last4);
  else
    perform vault.update_secret(v_id, p_key);
    update public.ai_settings set key_last4 = v_last4, updated_at = now() where user_id = p_user;
  end if;
  return v_last4;
end $$;

create or replace function public.get_anthropic_key(p_user uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare v_key text;
begin
  select s.decrypted_secret into v_key
  from public.ai_settings a join vault.decrypted_secrets s on s.id = a.vault_secret_id
  where a.user_id = p_user;
  return v_key;
end $$;

create or replace function public.delete_anthropic_key(p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  delete from public.ai_settings where user_id = p_user returning vault_secret_id into v_id;
  if v_id is not null then
    delete from vault.secrets where id = v_id;
  end if;
end $$;

revoke all on function public.set_anthropic_key(uuid, text)  from public, anon, authenticated;
revoke all on function public.get_anthropic_key(uuid)        from public, anon, authenticated;
revoke all on function public.delete_anthropic_key(uuid)     from public, anon, authenticated;
grant execute on function public.set_anthropic_key(uuid, text) to service_role;
grant execute on function public.get_anthropic_key(uuid)       to service_role;
grant execute on function public.delete_anthropic_key(uuid)    to service_role;
