-- Minimal stand-in for the bits of Supabase that the migrations rely on,
-- so they can be tested on a plain Postgres (no Docker needed).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
-- auth.jwt(): the request's claims. Connector (OAuth) tokens carry a client_id claim.
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to authenticated, anon;
grant usage on schema public to authenticated, anon;
-- Like a current Supabase project: tables are NOT granted to anon/authenticated by default,
-- so the migrations must grant what the app needs.
alter default privileges in schema public grant all on tables to service_role;
