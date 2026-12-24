-- Nutrition: a food log, saved foods and daily targets, in their own schema apart from Gym Pal's
-- and the pantry's data. Same pattern as the pantry:
--   * every row belongs to one user (user_id); row level security keeps each person in their rows;
--   * Claude writes through claude_agent, scoped to one owner via public.current_owner();
--   * the schema stays out of the Data API; the app uses the public nutrition_* views;
--   * rows are never hard-deleted: removing sets deleted_at.
-- Unlike the pantry, connector (OAuth) tokens may write here, because logging food by talking to
-- Claude is the point of the nutrition connector (supabase/functions/nutrition-mcp).

create schema if not exists nutrition;
revoke all on schema nutrition from public, anon;
grant usage on schema nutrition to authenticated, claude_agent, service_role;

-- ---------------------------------------------------------------------------
-- Saved foods: things eaten often (a shake, a recipe, a branded product), with macros per serving.
-- ---------------------------------------------------------------------------
create table nutrition.foods (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default public.current_owner() references auth.users(id) on delete cascade,
  name             text not null check (length(trim(name)) between 1 and 120),
  serving_quantity numeric(10,2) check (serving_quantity is null or serving_quantity > 0),
  serving_unit     text check (serving_unit is null or length(serving_unit) <= 20),
  kcal             numeric(7,1) not null check (kcal >= 0),
  protein_g        numeric(6,1) check (protein_g is null or protein_g >= 0),
  carbs_g          numeric(6,1) check (carbs_g is null or carbs_g >= 0),
  fat_g            numeric(6,1) check (fat_g is null or fat_g >= 0),
  notes            text check (notes is null or length(notes) <= 500),
  created_by       text not null default 'user' check (created_by in ('user','claude')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (id, user_id)
);
comment on table nutrition.foods is 'Saved foods and recipes, macros per serving. Soft delete via deleted_at.';
create unique index foods_user_name_uidx on nutrition.foods (user_id, lower(trim(name))) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Food log: one row per thing eaten.
-- ---------------------------------------------------------------------------
create table nutrition.entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.current_owner() references auth.users(id) on delete cascade,
  eaten_on    date not null,                       -- the person's own day
  eaten_at    timestamptz,                         -- optional exact time
  meal        text not null default 'snack' check (meal in ('breakfast','lunch','dinner','snack')),
  name        text not null check (length(trim(name)) between 1 and 160),
  quantity    numeric(10,2) check (quantity is null or quantity >= 0),
  unit        text check (unit is null or length(unit) <= 20),
  kcal        numeric(7,1) not null check (kcal >= 0),
  protein_g   numeric(6,1) check (protein_g is null or protein_g >= 0),
  carbs_g     numeric(6,1) check (carbs_g is null or carbs_g >= 0),
  fat_g       numeric(6,1) check (fat_g is null or fat_g >= 0),
  food_id     uuid,
  notes       text check (notes is null or length(notes) <= 500),
  source      text not null default 'app' check (source in ('app','claude','import')),
  created_by  text not null default 'user' check (created_by in ('user','claude')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  -- A linked saved food must belong to the same person.
  foreign key (food_id, user_id) references nutrition.foods (id, user_id) on delete set null (food_id)
);
comment on table nutrition.entries is 'Food log, one row per item eaten. Soft delete via deleted_at.';
create index entries_user_day_idx on nutrition.entries (user_id, eaten_on) where deleted_at is null;
create index entries_food_idx on nutrition.entries (food_id);

-- ---------------------------------------------------------------------------
-- Targets: daily goals from a date on. A day uses the latest target that started on or before it.
-- ---------------------------------------------------------------------------
create table nutrition.targets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.current_owner() references auth.users(id) on delete cascade,
  starts_on   date not null,
  kcal        numeric(7,1) not null check (kcal > 0),
  protein_g   numeric(6,1) check (protein_g is null or protein_g >= 0),
  carbs_g     numeric(6,1) check (carbs_g is null or carbs_g >= 0),
  fat_g       numeric(6,1) check (fat_g is null or fat_g >= 0),
  notes       text check (notes is null or length(notes) <= 300),
  created_by  text not null default 'user' check (created_by in ('user','claude')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
comment on table nutrition.targets is 'Daily macro targets, each valid from starts_on until the next one.';
create unique index targets_user_start_uidx on nutrition.targets (user_id, starts_on) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Trigger: server owns created_by / timestamps.
-- ---------------------------------------------------------------------------
create or replace function nutrition.stamp_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := case when current_user = 'claude_agent' then 'claude' else 'user' end;
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.user_id := old.user_id;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function nutrition.stamp_row() from public, anon;

create trigger stamp_row before insert or update on nutrition.foods
  for each row execute function nutrition.stamp_row();
create trigger stamp_row before insert or update on nutrition.entries
  for each row execute function nutrition.stamp_row();
create trigger stamp_row before insert or update on nutrition.targets
  for each row execute function nutrition.stamp_row();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['foods','entries','targets'] loop
    execute format('alter table nutrition.%I enable row level security', t);
    execute format('alter table nutrition.%I force row level security', t);
    -- Signed-in people (app or connector): only their own rows.
    execute format($p$create policy owner_all on nutrition.%I for all to authenticated
                      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))$p$, t);
    -- Claude in his chats: only the owner set in this transaction. No hard delete.
    execute format($p$create policy claude_read on nutrition.%I for select to claude_agent
                      using (user_id = (select public.current_owner()))$p$, t);
    execute format($p$create policy claude_insert on nutrition.%I for insert to claude_agent
                      with check (user_id = (select public.current_owner()))$p$, t);
    execute format($p$create policy claude_update on nutrition.%I for update to claude_agent
                      using (user_id = (select public.current_owner())) with check (user_id = (select public.current_owner()))$p$, t);
  end loop;
end $$;

revoke all on all tables in schema nutrition from public, anon;
-- No delete grant: rows are removed by setting deleted_at.
grant select, insert, update on nutrition.foods, nutrition.entries, nutrition.targets to authenticated, claude_agent;
grant all on nutrition.foods, nutrition.entries, nutrition.targets to service_role;

-- ---------------------------------------------------------------------------
-- Day totals with the target that applies to each day. security_invoker: caller's RLS applies.
-- carbs/fat sums skip items without them; *_missing counts those items.
-- ---------------------------------------------------------------------------
create view nutrition.day_totals with (security_invoker = true) as
select e.user_id,
       e.eaten_on,
       count(*)::int                                   as items,
       round(sum(e.kcal), 0)                           as kcal,
       round(sum(coalesce(e.protein_g, 0)), 1)         as protein_g,
       round(sum(coalesce(e.carbs_g, 0)), 1)           as carbs_g,
       round(sum(coalesce(e.fat_g, 0)), 1)             as fat_g,
       count(*) filter (where e.carbs_g is null)::int  as carbs_missing,
       count(*) filter (where e.fat_g is null)::int    as fat_missing,
       t.kcal      as target_kcal,
       t.protein_g as target_protein_g,
       t.carbs_g   as target_carbs_g,
       t.fat_g     as target_fat_g
from nutrition.entries e
left join lateral (
  select t.* from nutrition.targets t
  where t.user_id = e.user_id and t.deleted_at is null and t.starts_on <= e.eaten_on
  order by t.starts_on desc limit 1
) t on true
where e.deleted_at is null
group by e.user_id, e.eaten_on, t.kcal, t.protein_g, t.carbs_g, t.fat_g;
revoke all on nutrition.day_totals from public, anon;
grant select on nutrition.day_totals to authenticated, claude_agent, service_role;

-- ---------------------------------------------------------------------------
-- App API: public views (security_invoker). user_id left out: inserts take the signed-in user.
-- ---------------------------------------------------------------------------
create view public.nutrition_entries with (security_invoker = true) as
select id, eaten_on, eaten_at, meal, name, quantity, unit, kcal, protein_g, carbs_g, fat_g, food_id,
       notes, source, created_by, created_at, updated_at, deleted_at
from nutrition.entries;

create view public.nutrition_foods with (security_invoker = true) as
select id, name, serving_quantity, serving_unit, kcal, protein_g, carbs_g, fat_g, notes,
       created_by, created_at, updated_at, deleted_at
from nutrition.foods;

create view public.nutrition_targets with (security_invoker = true) as
select id, starts_on, kcal, protein_g, carbs_g, fat_g, notes, created_by, created_at, updated_at, deleted_at
from nutrition.targets;

create view public.nutrition_days with (security_invoker = true) as
select eaten_on, items, kcal, protein_g, carbs_g, fat_g, carbs_missing, fat_missing,
       target_kcal, target_protein_g, target_carbs_g, target_fat_g
from nutrition.day_totals;

revoke all on public.nutrition_entries, public.nutrition_foods, public.nutrition_targets, public.nutrition_days from public, anon;
grant select, insert, update on public.nutrition_entries, public.nutrition_foods, public.nutrition_targets to authenticated;
grant select on public.nutrition_days to authenticated;
grant select on public.nutrition_entries, public.nutrition_foods, public.nutrition_targets, public.nutrition_days to service_role;
