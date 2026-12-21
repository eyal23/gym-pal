-- Wanted pantry: what Eyal wants to always have, beside what he has now.
-- wanted = keep this in stock; wanted_quantity = how much to have (null = "just have some").
-- quantity 0 means out of stock; quantity null still means "have some, amount not tracked".
alter table pantry.items
  add column wanted boolean not null default false,
  add column wanted_quantity numeric(10,2) check (wanted_quantity is null or wanted_quantity > 0),
  add constraint items_wanted_quantity_needs_wanted check (wanted_quantity is null or wanted);

-- Restock candidates now also cover the wanted pantry. Columns are appended (reason gains
-- 'missing' and 'below_wanted'); to_buy is the amount that brings it back to wanted_quantity.
create or replace view pantry.restock_candidates with (security_invoker = true) as
select i.id, i.user_id, i.name, i.category, i.quantity, i.unit, i.location, i.expires_on,
       i.low_stock_threshold,
       case
         when i.wanted and i.quantity = 0 then 'missing'
         when i.wanted and i.wanted_quantity is not null and i.quantity < i.wanted_quantity then 'below_wanted'
         when i.low_stock_threshold is not null and coalesce(i.quantity, 0) <= i.low_stock_threshold then 'low_stock'
         else 'expiring'
       end as reason,
       i.wanted,
       i.wanted_quantity,
       case
         when i.wanted_quantity is not null and coalesce(i.quantity, 0) < i.wanted_quantity
           then i.wanted_quantity - coalesce(i.quantity, 0)
       end as to_buy
from pantry.items i
where i.deleted_at is null
  and ((i.wanted and i.quantity = 0)
       or (i.wanted and i.wanted_quantity is not null and i.quantity < i.wanted_quantity)
       or (i.low_stock_threshold is not null and coalesce(i.quantity, 0) <= i.low_stock_threshold)
       or (i.expires_on is not null and i.expires_on <= current_date + 3))
  and not exists (select 1 from pantry.grocery_items g
                  where g.pantry_item_id = i.id and g.status = 'needed' and g.deleted_at is null);

create or replace view public.pantry_items with (security_invoker = true) as
select id, name, category, quantity, unit, location, expires_on, low_stock_threshold, notes,
       created_by, created_at, updated_at, deleted_at, wanted, wanted_quantity
from pantry.items;

create or replace view public.pantry_restock with (security_invoker = true) as
select id, name, category, quantity, unit, location, expires_on, low_stock_threshold, reason,
       wanted, wanted_quantity, to_buy
from pantry.restock_candidates;

-- Buying something you were out of (quantity 0) with no amount on the list now marks it
-- "have some" (null) instead of leaving it at 0.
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
             when g.quantity is null then case when quantity = 0 or deleted_at is not null then null else quantity end
             when unit is not null and g.unit is not null and lower(unit) <> lower(g.unit)
               then case when quantity = 0 then null else quantity end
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
