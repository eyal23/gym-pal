-- What the supermarket-prices connector (Edge Function prices-mcp) calls.
-- Security definer because the prices schema isn't readable by API roles; each function reads only
-- the public price data, except prices_grocery_list, which reads the caller's own open grocery list.
-- Store keys look like "shufersal-322" (chain slug, dash, store id).

create or replace function prices.club_label(ids text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(case c when '0' then 'everyone' when '1' then 'club members'
                                   when '2' then 'credit-card holders' else 'other: ' || c end order by c), '{}')
  from unnest(coalesce(ids, '{}')) c
$$;

-- Tracked stores that have prices loaded, optionally limited to the given store keys.
create or replace function prices.loaded_stores(p_stores text[]) returns table (chain_id text, store_id text, key text)
language sql stable set search_path = '' as $$
  select s.chain_id, s.store_id, c.slug || '-' || s.store_id
  from prices.stores s join prices.chains c using (chain_id)
  where s.tracked and s.prices_loaded_at is not null
    and (p_stores is null or cardinality(p_stores) = 0 or c.slug || '-' || s.store_id = any (p_stores))
$$;

create or replace function prices.store_json(p_chain text, p_store text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('store', c.slug || '-' || s.store_id, 'chain', c.name, 'name', s.name,
                            'address', s.address, 'city', s.city)
  from prices.stores s join prices.chains c using (chain_id)
  where s.chain_id = p_chain and s.store_id = p_store
$$;

-- Active promotions for one item at one store.
create or replace function prices.item_promos(p_chain text, p_store text, p_item text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'description', p.description, 'discounted_price', p.discounted_price, 'min_qty', p.min_qty,
           'max_qty', p.max_qty, 'discount_rate', p.discount_rate, 'min_purchase_amount', p.min_purchase_amount,
           'for', prices.club_label(p.club_ids), 'ends_at', p.ends_at, 'items_in_deal', p.item_count,
           'needs_coupon', p.is_coupon, 'gift', pi.is_gift) order by p.ends_at), '[]'::jsonb)
  from prices.promotion_items pi
  join prices.promotions p using (chain_id, store_id, promotion_id)
  where pi.chain_id = p_chain and pi.store_id = p_store and pi.item_code = p_item
    and (p.ends_at is null or p.ends_at >= now()) and (p.starts_at is null or p.starts_at <= now())
$$;

-- ---------------------------------------------------------------------------

create or replace function public.prices_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'chains', coalesce((select jsonb_agg(jsonb_build_object(
        'chain', c.name, 'slug', c.slug,
        'stores_in_chain', (select count(*) from prices.stores s where s.chain_id = c.chain_id),
        'tracked_stores', (select count(*) from prices.stores s where s.chain_id = c.chain_id and s.tracked),
        'stores_with_prices', (select count(*) from prices.stores s where s.chain_id = c.chain_id and s.tracked and s.prices_loaded_at is not null),
        'newest_prices_loaded_at', (select max(prices_loaded_at) from prices.stores s where s.chain_id = c.chain_id),
        'oldest_prices_loaded_at', (select min(prices_loaded_at) from prices.stores s where s.chain_id = c.chain_id and s.tracked)))
      from prices.chains c), '[]'::jsonb),
    'last_run', (select jsonb_build_object('finished_at', finished_at, 'ok', ok, 'summary', summary)
                 from prices.load_runs order by id desc limit 1),
    'not_covered', 'Rami Levy, Victory, Carrefour, Yochananof, Tiv Taam, AM:PM, Osher Ad and Mahsanei HaShuk publish only to Israeli connections, so they are not loaded yet.',
    'freshness', 'Each store''s full price file (published daily) is reloaded when a newer one appears; the loader checks four times a day.')
$$;

create or replace function public.prices_stores(p_query text default null, p_city text default null, p_tracked_only boolean default true)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'chain', x->>'city', x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('store', c.slug || '-' || s.store_id, 'chain', c.name, 'format', s.sub_chain_name,
      'name', s.name, 'address', s.address, 'city', s.city, 'tracked', s.tracked,
      'items', s.item_count, 'promotions', s.promo_count, 'prices_loaded_at', s.prices_loaded_at) as x
    from prices.stores s join prices.chains c using (chain_id)
    where (not coalesce(p_tracked_only, true) or s.tracked)
      and (p_city is null or s.city ilike '%' || p_city || '%' or s.city_code = p_city)
      and (p_query is null or concat_ws(' ', s.name, s.address, s.city, s.sub_chain_name, c.name, c.name_he, c.slug, s.store_id) ilike '%' || p_query || '%')
    limit 300) q
$$;

create or replace function public.prices_search(p_query text, p_stores text[] default null, p_limit integer default 15)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q    text := btrim(coalesce(p_query, ''));
  pats text[];
  lim  int := least(greatest(coalesce(p_limit, 15), 1), 40);
  res  jsonb;
begin
  if length(q) < 2 then
    return jsonb_build_object('error', 'Give a product name, brand or barcode of at least 2 characters.');
  end if;
  select array_agg('%' || t || '%') into pats from unnest(regexp_split_to_array(q, '\s+')) t where t <> '';
  with st as (select * from prices.loaded_stores(p_stores)),
  m as (
    select i.*, extensions.similarity(i.name, q) as sim
    from prices.items i
    where (i.item_code = q or i.name ilike all (pats))
      and exists (select 1 from prices.store_prices sp join st on st.chain_id = sp.chain_id and st.store_id = sp.store_id
                  where sp.chain_id = i.chain_id and sp.item_code = i.item_code)
    order by (i.item_code = q) desc, extensions.similarity(i.name, q) desc, length(i.name)
    limit lim
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'item_code', m.item_code, 'chain', c.name, 'name', m.name, 'manufacturer', nullif(m.manufacturer, ''),
      'size', nullif(concat_ws(' ', nullif(m.quantity::text, '0'), nullif(m.unit_qty, '')), ''),
      'sold_by_weight', m.is_weighted,
      'min_price', p.min_price, 'max_price', p.max_price, 'stores_with_price', p.n,
      'unit_price', p.unit_price, 'unit', nullif(m.unit_of_measure, ''),
      'cheapest', p.cheapest, 'stores_with_deal', p.deals) order by (m.item_code = q) desc, m.sim desc, length(m.name)), '[]'::jsonb)
  into res
  from m
  join prices.chains c on c.chain_id = m.chain_id
  cross join lateral (
    select min(sp.price) as min_price, max(sp.price) as max_price, count(*) as n, min(sp.unit_price) as unit_price,
      (select jsonb_agg(z) from (select prices.store_json(sp2.chain_id, sp2.store_id) || jsonb_build_object('price', sp2.price) as z
         from prices.store_prices sp2 join st on st.chain_id = sp2.chain_id and st.store_id = sp2.store_id
         where sp2.chain_id = m.chain_id and sp2.item_code = m.item_code order by sp2.price limit 3) z3) as cheapest,
      (select count(distinct pi.store_id) from prices.promotion_items pi
         join prices.promotions pr using (chain_id, store_id, promotion_id)
         join st on st.chain_id = pi.chain_id and st.store_id = pi.store_id
         where pi.chain_id = m.chain_id and pi.item_code = m.item_code
           and (pr.ends_at is null or pr.ends_at >= now()) and (pr.starts_at is null or pr.starts_at <= now())) as deals
    from prices.store_prices sp join st on st.chain_id = sp.chain_id and st.store_id = sp.store_id
    where sp.chain_id = m.chain_id and sp.item_code = m.item_code
  ) p;
  return jsonb_build_object('query', q, 'results', res,
    'note', case when res = '[]'::jsonb then 'No match. Try fewer or other words (Hebrew product names), a brand, or the barcode.' end);
end $$;

create or replace function public.prices_item(p_item_code text, p_stores text[] default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with st as (select * from prices.loaded_stores(p_stores))
  select coalesce(jsonb_agg(jsonb_build_object(
      'item_code', i.item_code, 'chain', c.name, 'name', i.name, 'manufacturer', nullif(i.manufacturer, ''),
      'country', nullif(i.country, ''), 'size', nullif(concat_ws(' ', nullif(i.quantity::text, '0'), nullif(i.unit_qty, '')), ''),
      'sold_by_weight', i.is_weighted, 'unit', nullif(i.unit_of_measure, ''),
      'stores', (select coalesce(jsonb_agg(prices.store_json(sp.chain_id, sp.store_id) || jsonb_build_object(
                    'price', sp.price, 'unit_price', sp.unit_price, 'price_updated_at', sp.price_updated_at,
                    'deals', prices.item_promos(sp.chain_id, sp.store_id, sp.item_code)) order by sp.price), '[]'::jsonb)
                 from prices.store_prices sp join st on st.chain_id = sp.chain_id and st.store_id = sp.store_id
                 where sp.chain_id = i.chain_id and sp.item_code = i.item_code))), '[]'::jsonb)
  from prices.items i join prices.chains c using (chain_id)
  where i.item_code = btrim(p_item_code)
$$;

-- p_items: [{"item_code": "7290000042435", "quantity": 2}, ...]. Quantity is units, or kg for items sold by weight.
create or replace function public.prices_basket(p_items jsonb, p_stores text[] default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with want as (
    select btrim(x->>'item_code') as item_code, coalesce(nullif(x->>'quantity', '')::numeric, 1) as qty
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) x
    where coalesce(btrim(x->>'item_code'), '') <> ''
  ),
  st as (select * from prices.loaded_stores(p_stores)),
  have as (
    select st.chain_id, st.store_id, w.item_code, w.qty, sp.price
    from st cross join want w
    left join prices.store_prices sp on sp.chain_id = st.chain_id and sp.store_id = st.store_id and sp.item_code = w.item_code
  ),
  per_store as (
    select chain_id, store_id,
      count(price) as found, round(sum(price * qty), 2) as total,
      coalesce(jsonb_agg(item_code) filter (where price is null), '[]'::jsonb) as missing,
      (select count(distinct pi.item_code) from prices.promotion_items pi join prices.promotions pr using (chain_id, store_id, promotion_id)
        where pi.chain_id = h.chain_id and pi.store_id = h.store_id and pi.item_code in (select item_code from want)
          and (pr.ends_at is null or pr.ends_at >= now()) and (pr.starts_at is null or pr.starts_at <= now())) as items_on_deal
    from have h group by chain_id, store_id
  )
  select jsonb_build_object(
    'items_asked', (select count(*) from want),
    'stores', coalesce((select jsonb_agg(prices.store_json(chain_id, store_id) || jsonb_build_object(
        'found', found, 'total_regular_price', total, 'missing', missing, 'items_on_deal', items_on_deal)
        order by found desc, total) from (select * from per_store order by found desc, total limit 10) t), '[]'::jsonb),
    'cheapest_each', coalesce((select jsonb_agg(jsonb_build_object('item_code', w.item_code, 'quantity', w.qty,
        'name', (select i.name from prices.items i where i.item_code = w.item_code limit 1),
        'best', (select prices.store_json(h.chain_id, h.store_id) || jsonb_build_object('price', h.price)
                 from have h where h.item_code = w.item_code and h.price is not null order by h.price limit 1)))
      from want w), '[]'::jsonb),
    'note', 'Totals use regular shelf prices; deals (often club-only or multi-buy) are listed by prices_item.')
$$;

-- The caller's own open grocery list from the pantry (read-only).
create or replace function public.prices_grocery_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'quantity', g.quantity, 'unit', g.unit, 'notes', g.notes)
                            order by g.created_at), '[]'::jsonb)
  from pantry.grocery_items g
  where g.user_id = auth.uid() and g.status = 'needed' and g.deleted_at is null
$$;

do $$
declare f text;
begin
  foreach f in array array['prices_status()', 'prices_stores(text, text, boolean)', 'prices_search(text, text[], integer)',
                           'prices_item(text, text[])', 'prices_basket(jsonb, text[])', 'prices_grocery_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on all functions in schema prices from public;
