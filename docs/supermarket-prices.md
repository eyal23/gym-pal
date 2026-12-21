# Supermarket prices connector

A Claude connector for the prices that large Israeli food chains must publish online under the
Food Law (חוק קידום התחרות בענף המזון, 2014, sec. 30): every store's full price list and its
running deals, as machine-readable files that anyone may use.

## Add it to Claude

Open
<https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Supermarket%20prices&connectorUrl=https%3A%2F%2Fncrjzzuypvvzvxsrhxea.supabase.co%2Ffunctions%2Fv1%2Fprices-mcp%2Fmcp>
(or Customize > Connectors > **Add custom connector**, name `Supermarket prices`, URL
`https://ncrjzzuypvvzvxsrhxea.supabase.co/functions/v1/prices-mcp/mcp`, advanced settings empty),
and press **Add**. There's no sign-in.

Then ask things like *"How much is Tnuva cottage 5% at the Shufersal on Ibn Gabirol?"* or *"Which
Shufersal is cheapest for milk, eggs and cottage?"*.

## What it can do (all read-only)

| Tool | What it returns |
|---|---|
| `prices_status` | Chains and stores loaded, when they were refreshed, what isn't covered |
| `list_stores` | Stores with their keys (`shufersal-596`), format, address, city |
| `search_products` | Products matching Hebrew words, a brand or a barcode, with min/max price, cheapest stores and how many stores have a deal |
| `get_item_prices` | One item at every store, cheapest first, with unit price and its deals (multi-buy, club-only, coupon) |
| `compare_basket` | A list of item codes + quantities priced per store: total, missing items, items on a deal; cheapest store per item |

Totals use regular shelf prices. Deals are listed separately, because many are for club members,
need a coupon, or need a minimum quantity or spend.

## What's covered

- **Shufersal**, every Tel Aviv-Yafo supermarket in its store file (Sheli, Express, Deal; 23 stores).
  Its Be drugstores are left out.
- Not yet: Rami Levy, Victory, Carrefour/Yeinot Bitan, Yochananof, Tiv Taam, AM:PM, Osher Ad,
  Mahsanei HaShuk. Their file servers (url.retail.publishedprices.co.il, laibcatalog.co.il,
  prices.carrefour.co.il) only answer connections from Israel; from GitHub's and Supabase's servers
  they time out or refuse. Adding them needs the loader to run on a machine in Israel (see below).

To track more stores (another city, a specific branch), set `tracked = true` on its row in
`prices.stores`; the next run loads it. Stores in Tel Aviv-Yafo (CBS code 5000) start out tracked.

## How it works

```
GitHub Actions (prices-load.yml, 4x a day)          Supabase project gym-pal
  scripts/prices/load.py                              prices-ingest (Edge Function)
   - store list, newest PriceFull + PromoFull ──POST──>  checks the run's GitHub OIDC token
     per tracked store from prices.shufersal.co.il      calls prices_ingest_* (service role only)
   - parses the XML                                    ↓
                                                     schema `prices` (not exposed in the API)
Claude ─(no sign-in)─> prices-mcp (Edge Function, rate-limited) ──RPC, service role──> public.prices_* (read-only)
```

- **Data**: schema `prices` (chains, stores, items, store_prices, promotions, promotion_items,
  load_runs). Public data, nothing per user, apart from Gym Pal's tables and the pantry. RLS is on
  with no policies; only the `prices_*` SQL functions read or write it. `prices.rate_hits` holds the
  limiter's counters (hashed caller, minute, count; rows older than 3 days are removed). About 80 MB for the Tel Aviv
  stores, well inside the free plan's 500 MB.
- **Loading**: each run checks every tracked store's newest full price and promo files and loads
  only the ones that changed (Shufersal publishes full files daily, around 03:00). Deals that have
  ended are dropped.
- **No stored secret**: the workflow asks GitHub for an OIDC token (`id-token: write`), and
  `prices-ingest` accepts only tokens GitHub signed for this repository's
  `.github/workflows/prices-load.yml` on `main` (a fork, another workflow or another branch is
  refused). Then it calls `prices_ingest_chain / _store / _run`, which only the service role may run.
- **Reading, no sign-in** (chosen 2026-12-20): anyone with the URL can use `prices-mcp`, so it only
  offers public price data, never anything per user (no pantry or grocery list). The
  `public.prices_*` functions are granted to the service role only, which prices-mcp holds, so the
  public Data API key can't call them directly.
- **Abuse limits**: every tool call goes through `prices_rate_check`: 30 calls a minute per caller
  (keyed by a hash of the caller's address; everyone using it through Claude may share Anthropic's
  addresses) and 3,000 calls a day for everyone together; past that, tools answer "try again later".
  Requests over 64 KB, batches over 10 messages, searches over 100 characters, baskets over 100 items
  and more than 50 store keys are refused or cut. What's left exposed: anyone can read the public
  prices up to those limits, and every request, even a refused one, still counts as an Edge Function
  invocation (500,000 a month on the free plan). To close it, delete or rename the function.
- **Freshness**: GitHub may delay scheduled runs, and it pauses scheduled workflows in a repository
  with no activity for 60 days (re-enable it on the Actions tab).

Run by hand: Actions > Supermarket prices > Run workflow (`force` reloads every store, `dry_run`
only downloads and parses). Locally: `python scripts/prices/load.py --dry-run --limit 2`.

Tests: `node --experimental-strip-types --test supabase/tests/prices_mcp_handler.test.mjs supabase/tests/prices_ingest_handler.test.mjs`.

## Adding the chains that need an Israeli connection

`load.py` keeps each chain as a small source class (`Shufersal`). The others use three publishing
systems: Cerberus FTP (`url.retail.publishedprices.co.il`, a public user name per chain: Rami Levy,
Yochananof, Osher Ad, Tiv Taam, Dor Alon/AM:PM), laibcatalog.co.il (Victory, Mahsanei HaShuk) and
`prices.<chain>.co.il` pages (Carrefour). The XML is the same law-defined layout the parser already
reads. The open-source [il-supermarket-scraper](https://github.com/OpenIsraeliSupermarkets/israeli-supermarket-scarpers)
documents each one. The loader would have to run from an Israeli IP address, for example a
self-hosted GitHub Actions runner on a computer in Israel, and that runner's workflow would need
adding to `WORKFLOW_REFS` in `prices-ingest`.
