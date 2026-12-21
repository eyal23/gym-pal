-- Search ignores quote marks (geresh, gershayim, apostrophes) in the query and in product names.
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

revoke all on function public.prices_search(text, text[], integer) from public, anon;
grant execute on function public.prices_search(text, text[], integer) to authenticated;
