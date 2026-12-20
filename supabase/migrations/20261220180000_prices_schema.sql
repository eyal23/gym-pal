-- Supermarket prices (Israel's Food Law, sec. 30: large chains must publish every store's prices).
--
-- Public price data, kept in its own schema, apart from Gym Pal's tables and the pantry. Nothing here
-- belongs to a user. The schema is not exposed in the Data API: the loader (GitHub Actions,
-- scripts/prices/load.py) writes through its own login role, prices_loader, which can touch nothing
-- else, and the supermarket-prices connector reads through the public.prices_* functions
-- (20261220180100_prices_api.sql). See docs/supermarket-prices.md.

create extension if not exists pg_trgm with schema extensions;

create schema if not exists prices;
revoke all on schema prices from public, anon, authenticated;

create table prices.chains (
  chain_id   text primary key,          -- the chain's 13-digit GS1 code (e.g. 7290027600007)
  slug       text not null unique,      -- short name used in store keys (shufersal-322)
  name       text not null,
  name_he    text,
  created_at timestamptz not null default now()
);

create table prices.stores (
  chain_id         text not null references prices.chains on delete cascade,
  store_id         text not null,
  sub_chain_id     text,
  sub_chain_name   text,
  name             text,
  address          text,
  city             text,
  city_code        text,                -- CBS locality code when the chain gives one (5000 = Tel Aviv-Yafo)
  zip              text,
  store_type       text,
  tracked          boolean not null default false,  -- prices are loaded only for tracked stores
  prices_file      text,
  prices_loaded_at timestamptz,
  item_count       integer,
  promos_file      text,
  promos_loaded_at timestamptz,
  promo_count      integer,
  seen_at          timestamptz not null default now(),  -- last time the chain's store file listed it
  updated_at       timestamptz not null default now(),
  primary key (chain_id, store_id)
);

create table prices.items (
  chain_id        text not null references prices.chains on delete cascade,
  item_code       text not null,        -- barcode when item_type = 1; the chain's own code when 0 (produce etc.)
  item_type       smallint,
  name            text not null,
  manufacturer    text,
  country         text,
  description     text,
  unit_qty        text,
  quantity        numeric,
  unit_of_measure text,
  is_weighted     boolean,
  qty_in_package  text,
  updated_at      timestamptz not null default now(),
  primary key (chain_id, item_code)
);
create index items_name_trgm_idx on prices.items using gin (name extensions.gin_trgm_ops);
create index items_code_idx on prices.items (item_code);

create table prices.store_prices (
  chain_id         text not null,
  store_id         text not null,
  item_code        text not null,
  price            numeric(10,2) not null,
  unit_price       numeric(10,2),
  allow_discount   boolean,
  price_updated_at timestamptz,
  primary key (chain_id, store_id, item_code),
  foreign key (chain_id, store_id) references prices.stores on delete cascade
);
create index store_prices_item_idx on prices.store_prices (chain_id, item_code);

create table prices.promotions (
  chain_id                  text not null,
  store_id                  text not null,
  promotion_id              text not null,
  description               text,
  starts_at                 timestamptz,
  ends_at                   timestamptz,
  reward_type               smallint,
  discount_type             smallint,
  discount_rate             numeric,
  discounted_price          numeric(10,2),
  discounted_price_per_unit numeric(10,2),
  min_qty                   numeric,
  max_qty                   numeric,
  min_purchase_amount       numeric,
  club_ids                  text[],   -- 0 everyone, 1 club members, 2 credit-card holders, 3 other
  allow_multiple            boolean,
  is_coupon                 boolean,   -- needs a coupon (Shufersal app/club coupon)
  remarks                   text,
  item_count                integer,
  primary key (chain_id, store_id, promotion_id),
  foreign key (chain_id, store_id) references prices.stores on delete cascade
);

create table prices.promotion_items (
  chain_id     text not null,
  store_id     text not null,
  promotion_id text not null,
  item_code    text not null,
  is_gift      boolean not null default false,
  primary key (chain_id, store_id, promotion_id, item_code),
  foreign key (chain_id, store_id, promotion_id) references prices.promotions on delete cascade
);
create index promotion_items_item_idx on prices.promotion_items (chain_id, item_code, store_id);

create table prices.load_runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null,
  finished_at timestamptz,
  ok          boolean,
  summary     jsonb
);

-- Row level security on, with policies only for the loader. Nobody else reads these tables directly.
do $$
declare t text;
begin
  foreach t in array array['chains','stores','items','store_prices','promotions','promotion_items','load_runs'] loop
    execute format('alter table prices.%I enable row level security', t);
  end loop;
end $$;

-- The loader's own login role (password set outside migrations, kept in the repo's Actions secrets).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'prices_loader') then
    create role prices_loader login noinherit nocreatedb nocreaterole connection limit 3;
  end if;
end $$;
alter role prices_loader set statement_timeout = '5min';
alter role prices_loader set search_path = prices, pg_catalog;
grant usage on schema prices to prices_loader;
grant select, insert, update, delete on all tables in schema prices to prices_loader;
do $$
declare t text;
begin
  foreach t in array array['chains','stores','items','store_prices','promotions','promotion_items','load_runs'] loop
    execute format('create policy loader_all on prices.%I for all to prices_loader using (true) with check (true)', t);
  end loop;
end $$;
