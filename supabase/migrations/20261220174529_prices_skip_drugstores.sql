-- Shufersal's store file also lists its Be drugstores. They aren't grocery stores, so new ones start
-- untracked (the loader sends skip_sub_chains), and the ones tracked so far are untracked and cleared.
create or replace function public.prices_ingest_chain(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cid text := p->>'chain_id';
begin
  insert into prices.chains (chain_id, slug, name, name_he) values (cid, p->>'slug', p->>'name', p->>'name_he')
  on conflict (chain_id) do update set slug = excluded.slug, name = excluded.name, name_he = excluded.name_he;
  insert into prices.stores as s (chain_id, store_id, sub_chain_id, sub_chain_name, name, address, city, city_code, zip, store_type, tracked)
  select cid, x.store_id, x.sub_chain_id, x.sub_chain_name, x.name, x.address, x.city, x.city_code, x.zip, x.store_type,
         (coalesce(x.city_code, '') in (select jsonb_array_elements_text(coalesce(p->'track_cities', '[]')))
          or coalesce(x.city, '') in (select jsonb_array_elements_text(coalesce(p->'track_cities', '[]'))))
         and coalesce(x.sub_chain_name, '') not in (select jsonb_array_elements_text(coalesce(p->'skip_sub_chains', '[]')))
  from jsonb_to_recordset(coalesce(p->'stores', '[]')) as x(store_id text, sub_chain_id text, sub_chain_name text, name text,
       address text, city text, city_code text, zip text, store_type text)
  where coalesce(x.store_id, '') <> ''
  on conflict (chain_id, store_id) do update set sub_chain_id = excluded.sub_chain_id, sub_chain_name = excluded.sub_chain_name,
    name = excluded.name, address = excluded.address, city = excluded.city, city_code = excluded.city_code, zip = excluded.zip,
    store_type = excluded.store_type, seen_at = now(), updated_at = now();
  return (select coalesce(jsonb_agg(jsonb_build_object('store_id', store_id, 'prices_file', prices_file, 'promos_file', promos_file)
                                    order by length(store_id), store_id), '[]'::jsonb)
          from prices.stores where chain_id = cid and tracked);
end $$;
revoke all on function public.prices_ingest_chain(jsonb) from public, anon, authenticated;
grant execute on function public.prices_ingest_chain(jsonb) to service_role;

update prices.stores set tracked = false, prices_file = null, prices_loaded_at = null, item_count = null,
  promos_file = null, promos_loaded_at = null, promo_count = null
where chain_id = '7290027600007' and sub_chain_name = 'Be';
delete from prices.store_prices sp using prices.stores s
  where s.chain_id = sp.chain_id and s.store_id = sp.store_id and not s.tracked;
delete from prices.promotions pr using prices.stores s
  where s.chain_id = pr.chain_id and s.store_id = pr.store_id and not s.tracked;
