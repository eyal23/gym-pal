-- Generate workout switched from Claude to Google Gemini (free tier, each user's own key).
-- The key functions get provider-neutral names, and plans made by Gemini are labelled as such.

alter function public.set_anthropic_key(uuid, text) rename to set_ai_key;
alter function public.get_anthropic_key(uuid)       rename to get_ai_key;
alter function public.delete_anthropic_key(uuid)    rename to delete_ai_key;

create or replace function public.set_ai_key(p_user uuid, p_key text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_last4 text := right(p_key, 4);
begin
  select vault_secret_id into v_id from public.ai_settings where user_id = p_user;
  if v_id is null then
    v_id := vault.create_secret(p_key, 'ai_key_' || p_user::text, 'Gym Pal: user''s Gemini API key');
    insert into public.ai_settings (user_id, vault_secret_id, key_last4) values (p_user, v_id, v_last4);
  else
    perform vault.update_secret(v_id, p_key);
    update public.ai_settings set key_last4 = v_last4, updated_at = now() where user_id = p_user;
  end if;
  return v_last4;
end $$;

-- Rename keeps grants; restate them so the file reads on its own.
revoke all on function public.set_ai_key(uuid, text) from public, anon, authenticated;
revoke all on function public.get_ai_key(uuid)       from public, anon, authenticated;
revoke all on function public.delete_ai_key(uuid)    from public, anon, authenticated;
grant execute on function public.set_ai_key(uuid, text) to service_role;
grant execute on function public.get_ai_key(uuid)       to service_role;
grant execute on function public.delete_ai_key(uuid)    to service_role;

alter type public.author add value if not exists 'gemini';
