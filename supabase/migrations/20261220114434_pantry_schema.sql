-- Pantry: Eyal's pantry inventory and grocery list, kept in its own schema, apart from Gym Pal's data.
-- Every row belongs to one user (user_id). Row level security keeps each person inside their own rows.
-- Claude reads and writes through claude_agent, scoped to one owner via public.current_owner().
-- The schema is not exposed through the Data API; the app reaches it through public views
-- (see 20261220120504_pantry_api.sql).

create schema if not exists pantry;
revoke all on schema pantry from public, anon;
grant usage on schema pantry to authenticated, claude_agent, service_role;

-- ---------------------------------------------------------------------------
-- Pantry items
-- ---------------------------------------------------------------------------
create table pantry.items (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default public.current_owner() references auth.users(id) on delete cascade,
  name                text not null check (length(trim(name)) between 1 and 120),
  category            text check (category is null or length(category) <= 60),
  quantity            numeric(10,2) check (quantity is null or quantity >= 0),
  unit                text check (unit is null or length(unit) <= 20),
  location            text not null default 'shelf'
                        check (location in ('fridge','freezer','shelf','counter','other')),
  expires_on          date,
  low_stock_threshold numeric(10,2) check (low_stock_threshold is null or low_stock_threshold >= 0),
  notes               text check (notes is null or length(notes) <= 500),
  created_by          text not null default 'user' check (created_by in ('user','claude')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (id, user_id)
);
comment on table pantry.items is 'What is in the pantry, fridge and freezer, one row per item per user. Soft delete via deleted_at.';

create index items_user_active_idx on pantry.items (user_id, lower(name)) where deleted_at is null;
create index items_user_expiry_idx on pantry.items (user_id, expires_on) where deleted_at is null and expires_on is not null;

-- ---------------------------------------------------------------------------
-- Grocery list
-- ---------------------------------------------------------------------------
create table pantry.grocery_items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default public.current_owner() references auth.users(id) on delete cascade,
  name           text not null check (length(trim(name)) between 1 and 120),
  quantity       numeric(10,2) check (quantity is null or quantity >= 0),
  unit           text check (unit is null or length(unit) <= 20),
  status         text not null default 'needed' check (status in ('needed','bought','skipped')),
  pantry_item_id uuid,
  notes          text check (notes is null or length(notes) <= 500),
  created_by     text not null default 'user' check (created_by in ('user','claude')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  bought_at      timestamptz,
  deleted_at     timestamptz,
  -- The linked pantry item must belong to the same person.
  foreign key (pantry_item_id, user_id) references pantry.items (id, user_id) on delete set null (pantry_item_id)
);
comment on table pantry.grocery_items is 'Shopping list, optionally linked to a pantry item. Soft delete via deleted_at.';

create index grocery_user_status_idx on pantry.grocery_items (user_id, status) where deleted_at is null;
create index grocery_pantry_item_idx on pantry.grocery_items (pantry_item_id);

-- ---------------------------------------------------------------------------
-- Triggers: updated_at, who made the row, when it was bought
-- ---------------------------------------------------------------------------
create or replace function pantry.stamp_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := case when current_user = 'claude_agent' then 'claude' else 'user' end;
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  if tg_table_name = 'grocery_items' then
    if new.status = 'bought' and (tg_op = 'INSERT' or old.status is distinct from 'bought') then
      new.bought_at := coalesce(new.bought_at, now());
    elsif new.status <> 'bought' then
      new.bought_at := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function pantry.stamp_row() from public, anon;

create trigger stamp_row before insert or update on pantry.items
  for each row execute function pantry.stamp_row();
create trigger stamp_row before insert or update on pantry.grocery_items
  for each row execute function pantry.stamp_row();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table pantry.items enable row level security;
alter table pantry.items force row level security;
alter table pantry.grocery_items enable row level security;
alter table pantry.grocery_items force row level security;

-- People signed in to the app: only their own rows.
create policy owner_all on pantry.items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy owner_all on pantry.grocery_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Claude: only the owner set in this transaction (gympal.owner_id). Read, add and update; no hard delete.
create policy claude_read on pantry.items for select to claude_agent
  using (user_id = (select public.current_owner()));
create policy claude_insert on pantry.items for insert to claude_agent
  with check (user_id = (select public.current_owner()));
create policy claude_update on pantry.items for update to claude_agent
  using (user_id = (select public.current_owner())) with check (user_id = (select public.current_owner()));

create policy claude_read on pantry.grocery_items for select to claude_agent
  using (user_id = (select public.current_owner()));
create policy claude_insert on pantry.grocery_items for insert to claude_agent
  with check (user_id = (select public.current_owner()));
create policy claude_update on pantry.grocery_items for update to claude_agent
  using (user_id = (select public.current_owner())) with check (user_id = (select public.current_owner()));

-- ---------------------------------------------------------------------------
-- Grants (anon gets nothing)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema pantry from public, anon;
grant select, insert, update, delete on pantry.items, pantry.grocery_items to authenticated;
grant select, insert, update on pantry.items, pantry.grocery_items to claude_agent;
grant all on pantry.items, pantry.grocery_items to service_role;

-- ---------------------------------------------------------------------------
-- Restock candidates: low or out of stock, or expiring within 3 days, with no open grocery entry.
-- security_invoker so RLS of the caller applies.
-- ---------------------------------------------------------------------------
create view pantry.restock_candidates with (security_invoker = true) as
select i.id, i.user_id, i.name, i.category, i.quantity, i.unit, i.location, i.expires_on,
       i.low_stock_threshold,
       case
         when i.low_stock_threshold is not null and coalesce(i.quantity, 0) <= i.low_stock_threshold then 'low_stock'
         else 'expiring'
       end as reason
from pantry.items i
where i.deleted_at is null
  and ((i.low_stock_threshold is not null and coalesce(i.quantity, 0) <= i.low_stock_threshold)
       or (i.expires_on is not null and i.expires_on <= current_date + 3))
  and not exists (select 1 from pantry.grocery_items g
                  where g.pantry_item_id = i.id and g.status = 'needed' and g.deleted_at is null);
revoke all on pantry.restock_candidates from public, anon;
grant select on pantry.restock_candidates to authenticated, claude_agent, service_role;
