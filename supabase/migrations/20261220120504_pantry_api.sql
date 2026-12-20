-- Pantry web app API: the pantry schema stays out of the Data API; the app reaches it through
-- these public views and one function. All run as the caller (security_invoker), so the pantry
-- tables' row level security keeps every person inside their own rows.

-- Connector tokens (Claude connector, OAuth) are read-only on the pantry, as on Gym Pal's tables.
create policy connector_no_insert on pantry.items as restrictive for insert to authenticated
  with check (not (select public.is_oauth_client()));
create policy connector_no_update on pantry.items as restrictive for update to authenticated
  using (not (select public.is_oauth_client()));
create policy connector_no_delete on pantry.items as restrictive for delete to authenticated
  using (not (select public.is_oauth_client()));
create policy connector_no_insert on pantry.grocery_items as restrictive for insert to authenticated
  with check (not (select public.is_oauth_client()));
create policy connector_no_update on pantry.grocery_items as restrictive for update to authenticated
  using (not (select public.is_oauth_client()));
create policy connector_no_delete on pantry.grocery_items as restrictive for delete to authenticated
  using (not (select public.is_oauth_client()));

-- Simple views are updatable, so the app can select, insert and update through them.
-- user_id is left out: inserts take the table default (the signed-in user). No deletes: the app
-- removes rows by setting deleted_at.
create view public.pantry_items with (security_invoker = true) as
select id, name, category, quantity, unit, location, expires_on, low_stock_threshold, notes,
       created_by, created_at, updated_at, deleted_at
from pantry.items;

create view public.pantry_grocery_items with (security_invoker = true) as
select id, name, quantity, unit, status, pantry_item_id, notes, created_by, created_at,
       updated_at, bought_at, deleted_at
from pantry.grocery_items;

create view public.pantry_restock with (security_invoker = true) as
select id, name, category, quantity, unit, location, expires_on, low_stock_threshold, reason
from pantry.restock_candidates;

revoke all on public.pantry_items, public.pantry_grocery_items, public.pantry_restock from public, anon;
grant select, insert, update on public.pantry_items, public.pantry_grocery_items to authenticated;
grant select on public.pantry_restock to authenticated;
grant select on public.pantry_items, public.pantry_grocery_items, public.pantry_restock to service_role;

-- Mark a grocery item bought and, if asked, put it into the pantry:
--  linked pantry item -> add the bought quantity (when units match or one is blank) and restore it if removed;
--  otherwise an active pantry item with the same name -> link it and add the same way;
--  otherwise a new pantry item (on the shelf, editable later).
-- Returns the pantry item's id, or null when nothing was added.
create or replace function public.pantry_mark_bought(p_grocery_id uuid, p_add_to_pantry boolean default true)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  g pantry.grocery_items%rowtype;
  i pantry.items%rowtype;
begin
  update pantry.grocery_items set status = 'bought'
   where id = p_grocery_id and deleted_at is null
  returning * into g;
  if not found then
    raise exception 'grocery item not found' using errcode = 'P0002';
  end if;
  if not p_add_to_pantry then
    return null;
  end if;

  if g.pantry_item_id is not null then
    select * into i from pantry.items where id = g.pantry_item_id;
  end if;
  if i.id is null then
    select * into i from pantry.items
     where deleted_at is null and lower(trim(name)) = lower(trim(g.name))
     order by updated_at desc limit 1;
  end if;

  if i.id is null then
    insert into pantry.items (name, quantity, unit)
    values (trim(g.name), g.quantity, g.unit)
    returning * into i;
  else
    update pantry.items
       set quantity = case
             when g.quantity is null then quantity
             when unit is not null and g.unit is not null and lower(unit) <> lower(g.unit) then quantity
             when deleted_at is not null then g.quantity
             else coalesce(quantity, 0) + g.quantity
           end,
           unit = coalesce(unit, g.unit),
           deleted_at = null
     where id = i.id
    returning * into i;
  end if;

  update pantry.grocery_items set pantry_item_id = i.id where id = g.id and pantry_item_id is distinct from i.id;
  return i.id;
end $$;

revoke execute on function public.pantry_mark_bought(uuid, boolean) from public, anon;
grant execute on function public.pantry_mark_bought(uuid, boolean) to authenticated;
