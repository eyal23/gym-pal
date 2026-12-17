-- Pin search_path on trigger functions and keep current_owner() away from anonymous callers
-- (fixes the Supabase security advisor warnings).
alter function public.touch_updated_at() set search_path = '';
alter function public.stamp_claude_author() set search_path = '';
revoke execute on function public.current_owner() from public, anon;
grant execute on function public.current_owner() to authenticated, claude_agent, service_role;
