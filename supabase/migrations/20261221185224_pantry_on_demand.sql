-- Two kinds of pantry items: staples (wanted = true, keep them in the pantry) and on-demand
-- ingredients (wanted = false, bought for a specific dish). On-demand items never suggest a
-- restock by running out or expiring; only staples (and items with an explicit low-stock
-- threshold) do.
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
       or (i.wanted and i.expires_on is not null and i.expires_on <= current_date + 3))
  and not exists (select 1 from pantry.grocery_items g
                  where g.pantry_item_id = i.id and g.status = 'needed' and g.deleted_at is null);

comment on column pantry.items.wanted is 'true = staple, keep it in the pantry (restocked when out or short); false = on demand, bought for a specific dish.';
