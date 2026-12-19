-- Google Health export: finished workouts are sent to the user's Google Health account
-- (Google Health API, exercise data points) by the google-health Edge Function.
--
-- google_health_links        one row per connected user: encrypted Google tokens. Server only.
-- google_health_oauth_states short-lived sign-in attempts (state + PKCE verifier). Server only.
-- google_health_exports      which workout became which Google data point, and what was sent,
--                            so edits are patched and deletes removed instead of duplicated.
--                            The app may read its own rows.
--
-- Only the Edge Function (service_role) writes these tables. The app never sees a Google token.

create table public.google_health_links (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  refresh_token_enc  text not null,          -- AES-GCM, key derived from the Google client secret
  access_token_enc   text,
  access_expires_at  timestamptz,
  scope              text,
  time_zone          text,                   -- IANA name the app last reported, for UTC offsets
  connected_at       timestamptz not null default now(),
  last_sync_at       timestamptz,
  last_error         text,
  needs_reconnect    boolean not null default false,
  updated_at         timestamptz not null default now()
);

create table public.google_health_oauth_states (
  state          text primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  code_verifier  text not null,
  created_at     timestamptz not null default now()
);
create index on public.google_health_oauth_states (created_at);

create table public.google_health_exports (
  workout_id       uuid primary key,          -- no FK: the row must outlive a hard-deleted workout
  user_id          uuid not null references auth.users (id) on delete cascade,
  data_point_name  text,                      -- users/me/dataTypes/exercise/dataPoints/gympal-<workout id>
  payload_hash     text,
  sent_at          timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index on public.google_health_exports (user_id);

do $$
declare t text;
begin
  foreach t in array array['google_health_links', 'google_health_oauth_states', 'google_health_exports']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, claude_agent', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- The app may see which of its workouts were sent (and any error), never the tokens.
create policy owner_read on public.google_health_exports for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.google_health_exports to authenticated;

-- The Edge Function reads the user's workouts with the user's own token (RLS applies), so it needs
-- no extra grants on the workout tables.
