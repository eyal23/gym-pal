-- The connector no longer signs anyone in (his choice, 2026-12-20): the price tools are open to anyone
-- with the URL. So:
--   * prices_grocery_list goes away (no per-user data without a sign-in);
--   * the prices_* functions are callable by the service role only, which the prices-mcp Edge Function
--     uses, so nobody can call them straight through the Data API with the public key;
--   * caps: query <= 100 chars, basket <= 100 items, <= 50 store keys;
--   * prices_rate_check counts tool calls per caller per minute and for everyone per day.

drop function if exists public.prices_grocery_list();

create or replace function prices.loaded_stores(p_stores text[]) returns table (chain_id text, store_id text, key text)
language sql stable set search_path = '' as $$
  select s.chain_id, s.store_id, c.slug || '-' || s.store_id
  from prices.stores s join prices.chains c using (chain_id)
  where s.tracked and s.prices_loaded_at is not null
    and (p_stores is null or cardinality(p_stores) = 0 or c.slug || '-' || s.store_id = any (p_stores[1:50]))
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
  if length(q) > 100 then
    return jsonb_build_object('error', 'Search words are limited to 100 characters.');
  end if;
  if length(q) < 2 then
    return jsonb_build_object('error', 'Give a product name, brand or barcode of at least 2 characters.');
  end if;
  -- Quote marks are dropped on both sides, so קוטג' finds קוטג and ש"ח finds שח.
  select array_agg('%' || t || '%') into pats
  from unnest(regexp_split_to_array(translate(q, '''"׳״', ''), '\s+')) t where t <> '';
  with st as (select * from prices.loaded_stores(p_stores)),
  m as (
    select i.*, extensions.similarity(i.name, q) as sim
    from prices.items i
    where (i.item_code = q or translate(i.name, '''"׳״', '') ilike all (pats))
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

create or replace function public.prices_basket(p_items jsonb, p_stores text[] default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with want as (
    select btrim(x->>'item_code') as item_code, coalesce(nullif(x->>'quantity', '')::numeric, 1) as qty
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) x
    where coalesce(btrim(x->>'item_code'), '') <> ''
    limit 100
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


create table if not exists prices.rate_hits (
  bucket       text not null,          -- 'c:<hashed caller>' per minute, or 'all' per day
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, window_start)
);
alter table prices.rate_hits enable row level security;

-- p_client: a hash of the caller's address (the Edge Function never sends the address itself).
create or replace function public.prices_rate_check(p_client text, p_per_minute integer default 30, p_per_day integer default 3000)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n_client int; n_all int;
begin
  insert into prices.rate_hits as r (bucket, window_start, hits) values ('c:' || left(coalesce(p_client, '?'), 64), date_trunc('minute', now()), 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1 returning hits into n_client;
  insert into prices.rate_hits as r (bucket, window_start, hits) values ('all', date_trunc('day', now()), 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1 returning hits into n_all;
  if random() < 0.02 then
    delete from prices.rate_hits where window_start < now() - interval '3 days';
  end if;
  return jsonb_build_object('ok', n_client <= p_per_minute and n_all <= p_per_day,
                            'reason', case when n_all > p_per_day then 'daily' when n_client > p_per_minute then 'minute' end);
end $$;

do $$
declare f text;
begin
  foreach f in array array['prices_status()', 'prices_stores(text, text, boolean)', 'prices_search(text, text[], integer)',
                           'prices_item(text, text[])', 'prices_basket(jsonb, text[])', 'prices_rate_check(text, integer, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
