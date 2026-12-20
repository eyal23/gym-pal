-- The loader no longer logs in to the database. It runs in GitHub Actions and sends each store's
-- parsed files to the prices-ingest Edge Function, which accepts only GitHub's signed OIDC token for
-- this repository's prices-load workflow and calls these functions with the service role.
-- No password or secret is stored anywhere for it.

alter table prices.promotions add column if not exists is_coupon boolean;  -- needs a coupon (Shufersal app/club coupon)

do $$
declare t text;
begin
  foreach t in array array['chains','stores','items','store_prices','promotions','promotion_items','load_runs'] loop
    execute format('drop policy if exists loader_all on prices.%I', t);
  end loop;
end $$;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'prices_loader') then
    revoke all on all tables in schema prices from prices_loader;
    revoke usage on schema prices from prices_loader;
    drop role prices_loader;
  end if;
end $$;

-- p: {chain_id, slug, name, name_he, track_cities: [...], stores: [{store_id, sub_chain_id, sub_chain_name, name,
--     address, city, city_code, zip, store_type}]}. New stores in track_cities start out tracked.
-- Returns the tracked stores with the files already loaded for them.
create or replace function public.prices_ingest_chain(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cid text := p->>'chain_id';
begin
  insert into prices.chains (chain_id, slug, name, name_he) values (cid, p->>'slug', p->>'name', p->>'name_he')
  on conflict (chain_id) do update set slug = excluded.slug, name = excluded.name, name_he = excluded.name_he;
  insert into prices.stores as s (chain_id, store_id, sub_chain_id, sub_chain_name, name, address, city, city_code, zip, store_type, tracked)
  select cid, x.store_id, x.sub_chain_id, x.sub_chain_name, x.name, x.address, x.city, x.city_code, x.zip, x.store_type,
         coalesce(x.city_code, '') in (select jsonb_array_elements_text(coalesce(p->'track_cities', '[]')))
      or coalesce(x.city, '') in (select jsonb_array_elements_text(coalesce(p->'track_cities', '[]')))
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

-- p: {chain_id, store_id, prices_file?, items?: [...], promos_file?, promos?: [{..., items: [[item_code, is_gift], ...]}]}
-- Replaces that store's prices and/or promotions in one transaction.
create or replace function public.prices_ingest_store(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cid text := p->>'chain_id';
  sid text := p->>'store_id';
  n_items int; n_promos int; n_promo_items int;
begin
  if not exists (select 1 from prices.stores where chain_id = cid and store_id = sid) then
    raise exception 'Unknown store %/%', cid, sid;
  end if;
  if jsonb_typeof(p->'items') = 'array' then
    insert into prices.items as i (chain_id, item_code, item_type, name, manufacturer, country, description, unit_qty,
                                   quantity, unit_of_measure, is_weighted, qty_in_package)
    select cid, x.item_code, x.item_type, x.name, x.manufacturer, x.country, x.description, x.unit_qty, x.quantity,
           x.unit_of_measure, x.is_weighted, x.qty_in_package
    from jsonb_to_recordset(p->'items') as x(item_code text, item_type smallint, name text, manufacturer text, country text,
         description text, unit_qty text, quantity numeric, unit_of_measure text, is_weighted boolean, qty_in_package text)
    where coalesce(x.item_code, '') <> ''
    on conflict (chain_id, item_code) do update set item_type = excluded.item_type, name = excluded.name,
      manufacturer = excluded.manufacturer, country = excluded.country, description = excluded.description,
      unit_qty = excluded.unit_qty, quantity = excluded.quantity, unit_of_measure = excluded.unit_of_measure,
      is_weighted = excluded.is_weighted, qty_in_package = excluded.qty_in_package, updated_at = now()
    where (i.item_type, i.name, i.manufacturer, i.country, i.description, i.unit_qty, i.quantity, i.unit_of_measure,
           i.is_weighted, i.qty_in_package)
      is distinct from (excluded.item_type, excluded.name, excluded.manufacturer, excluded.country, excluded.description,
           excluded.unit_qty, excluded.quantity, excluded.unit_of_measure, excluded.is_weighted, excluded.qty_in_package);
    delete from prices.store_prices where chain_id = cid and store_id = sid;
    insert into prices.store_prices (chain_id, store_id, item_code, price, unit_price, allow_discount, price_updated_at)
    select cid, sid, x.item_code, x.price, x.unit_price, x.allow_discount, x.price_updated_at
    from jsonb_to_recordset(p->'items') as x(item_code text, price numeric, unit_price numeric, allow_discount boolean,
         price_updated_at timestamptz)
    where coalesce(x.item_code, '') <> '' and x.price is not null
    on conflict do nothing;
    get diagnostics n_items = row_count;
    update prices.stores set prices_file = p->>'prices_file', prices_loaded_at = now(), item_count = n_items
    where chain_id = cid and store_id = sid;
  end if;
  if jsonb_typeof(p->'promos') = 'array' then
    delete from prices.promotions where chain_id = cid and store_id = sid;
    insert into prices.promotions (chain_id, store_id, promotion_id, description, starts_at, ends_at, reward_type, discount_type,
      discount_rate, discounted_price, discounted_price_per_unit, min_qty, max_qty, min_purchase_amount, club_ids,
      allow_multiple, is_coupon, remarks, item_count)
    select cid, sid, x.promotion_id, x.description, x.starts_at, x.ends_at, x.reward_type, x.discount_type, x.discount_rate,
      x.discounted_price, x.discounted_price_per_unit, x.min_qty, x.max_qty, x.min_purchase_amount, x.club_ids,
      x.allow_multiple, x.is_coupon, x.remarks, jsonb_array_length(coalesce(x.items, '[]'))
    from jsonb_to_recordset(p->'promos') as x(promotion_id text, description text, starts_at timestamptz, ends_at timestamptz,
         reward_type smallint, discount_type smallint, discount_rate numeric, discounted_price numeric,
         discounted_price_per_unit numeric, min_qty numeric, max_qty numeric, min_purchase_amount numeric, club_ids text[],
         allow_multiple boolean, is_coupon boolean, remarks text, items jsonb)
    where coalesce(x.promotion_id, '') <> ''
    on conflict do nothing;
    get diagnostics n_promos = row_count;
    insert into prices.promotion_items (chain_id, store_id, promotion_id, item_code, is_gift)
    select cid, sid, x.promotion_id, e->>0, coalesce((e->>1)::boolean, false)
    from jsonb_to_recordset(p->'promos') as x(promotion_id text, items jsonb)
    cross join lateral jsonb_array_elements(coalesce(x.items, '[]')) e
    where coalesce(x.promotion_id, '') <> '' and coalesce(e->>0, '') <> ''
    on conflict do nothing;
    get diagnostics n_promo_items = row_count;
    update prices.stores set promos_file = p->>'promos_file', promos_loaded_at = now(), promo_count = n_promos
    where chain_id = cid and store_id = sid;
  end if;
  return jsonb_build_object('items', n_items, 'promos', n_promos, 'promo_items', n_promo_items);
end $$;

create or replace function public.prices_ingest_run(p jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  insert into prices.load_runs (started_at, finished_at, ok, summary)
  values ((p->>'started_at')::timestamptz, now(), (p->>'ok')::boolean, p->'summary')
  returning jsonb_build_object('id', id)
$$;

do $$
declare f text;
begin
  foreach f in array array['prices_ingest_chain(jsonb)', 'prices_ingest_store(jsonb)', 'prices_ingest_run(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
