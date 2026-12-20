"""Loads the supermarket price files that Israel's Food Law (sec. 30) makes large chains publish
into the `prices` schema of the Gym Pal Supabase project, for the supermarket-prices connector.

Each run: refresh the chain's store list, then for every tracked store download the newest
PriceFull and PromoFull files and replace that store's rows. Runs in GitHub Actions
(.github/workflows/prices-load.yml); see docs/supermarket-prices.md.

  python scripts/prices/load.py --dry-run          # download and parse only, print sizes
  DATABASE_URL=... python scripts/prices/load.py   # load into the database

Only Shufersal is enabled: the other big chains' file servers only answer Israeli connections,
so they need a loader that runs in Israel (see the doc).
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import io
import json
import os
import re
import sys
import time
import zipfile
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo

import requests
from lxml import etree, html

IL = ZoneInfo("Asia/Jerusalem")
UA = {"User-Agent": "Mozilla/5.0 (compatible; gym-pal-prices/1.0; Israeli price-transparency reader)"}
# CBS locality codes some chains put in <City>. Unknown codes are kept as they are.
CITY_CODES = {
    "5000": "תל אביב - יפו", "8600": "רמת גן", "6300": "גבעתיים", "6600": "חולון", "6200": "בת ים",
    "6100": "בני ברק", "6400": "הרצליה", "2650": "רמת השרון", "7900": "פתח תקווה", "3000": "ירושלים",
    "4000": "חיפה", "8300": "ראשון לציון", "7400": "נתניה", "9000": "באר שבע", "2640": "ראש העין",
    "8700": "רעננה", "6900": "כפר סבא", "8400": "רחובות", "2620": "קרית אונו", "7000": "לוד",
}
# Newly seen stores in these cities start out tracked (their prices are loaded every run).
DEFAULT_TRACKED_CITIES = {"5000", "תל אביב", "תל אביב - יפו", "תל אביב-יפו", "תל אביב יפו"}


def now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def get(url: str, timeout: int = 120, tries: int = 3) -> requests.Response:
    for i in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=timeout)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))
    raise AssertionError


def unpack(b: bytes) -> bytes:
    if b[:2] == b"\x1f\x8b":
        return gzip.decompress(b)
    if b[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(b))
        return z.read(z.namelist()[0])
    return b


def local(tag) -> str:
    return etree.QName(tag).localname.lower() if isinstance(tag, str) else ""


def fields(el) -> dict[str, str]:
    return {local(c.tag): (c.text or "").strip() for c in el if isinstance(c.tag, str) and len(c) == 0}


def num(s: str | None):
    if s is None:
        return None
    s = s.strip().replace(",", "")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def boolish(s: str | None):
    if s is None or s.strip() == "":
        return None
    return s.strip().lower() in ("1", "true", "y", "yes")


def il_time(date: str | None, hour: str | None = None) -> str | None:
    """Chains write local Israel times in a few formats; return ISO 8601 with offset, or None."""
    if not date:
        return None
    s = date.strip().replace("T", " ")
    if hour and len(s) <= 10:
        s = f"{s} {hour.strip()}"
    fmts = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%Y%m%d%H%M%S", "%Y%m%d%H%M", "%Y%m%d", "%d/%m/%Y %H:%M", "%d/%m/%Y")
    for cand in dict.fromkeys((s, s[:19], s[:16], s[:14], s[:12], s[:10], s[:8])):
        for fmt in fmts:
            if len(dt.datetime(2000, 10, 10, 10, 10, 10).strftime(fmt)) != len(cand):
                continue
            try:
                return dt.datetime.strptime(cand, fmt).replace(tzinfo=IL).isoformat()
            except ValueError:
                continue
    return None


# ---------- parsing (the law's XML layout; tag case varies between chains) ----------

def parse_stores(data: bytes) -> list[dict]:
    root = etree.fromstring(unpack(data))
    out = []
    for sub in root.iter():
        if local(sub.tag) != "subchain":
            continue
        sf = fields(sub)
        for st in sub.iter():
            if local(st.tag) not in ("store", "branch"):
                continue
            f = fields(st)
            if not f.get("storeid"):
                continue
            city = f.get("city", "")
            out.append({
                "store_id": str(int(f["storeid"])) if f["storeid"].isdigit() else f["storeid"],
                "sub_chain_id": sf.get("subchainid"), "sub_chain_name": sf.get("subchainname"),
                "name": f.get("storename"), "address": f.get("address"),
                "city": CITY_CODES.get(city, city) if city.isdigit() else city,
                "city_code": city if city.isdigit() else None,
                "zip": f.get("zipcode"), "store_type": f.get("storetype"),
            })
    return out


def parse_prices(data: bytes) -> list[dict]:
    rows, seen = [], set()
    for _, el in etree.iterparse(io.BytesIO(unpack(data)), events=("end",), recover=True, huge_tree=True):
        if local(el.tag) not in ("item", "product"):
            continue
        f = fields(el)
        el.clear()
        code = f.get("itemcode", "").strip()
        price = num(f.get("itemprice"))
        if not code or price is None or code in seen:
            continue
        seen.add(code)
        rows.append({
            "item_code": code, "item_type": int(f["itemtype"]) if f.get("itemtype", "").isdigit() else None,
            "name": f.get("itemname") or f.get("itemnm") or f.get("manufactureritemdescription") or code,
            "manufacturer": f.get("manufacturername") or f.get("manufacturename"),
            "country": f.get("manufacturecountry"), "description": f.get("manufactureritemdescription"),
            "unit_qty": f.get("unitqty"), "quantity": num(f.get("quantity")),
            "unit_of_measure": f.get("unitofmeasure"),
            "is_weighted": boolish(f.get("bisweighted") or f.get("biswighted")),
            "qty_in_package": f.get("qtyinpackage"), "price": price,
            "unit_price": num(f.get("unitofmeasureprice")), "allow_discount": boolish(f.get("allowdiscount")),
            "price_updated_at": il_time(f.get("priceupdatedate")),
        })
    return rows


def parse_promos(data: bytes, today: dt.date) -> list[dict]:
    """Both layouts in use: the law's (deal terms on <Promotion>, plain <Item> codes) and Shufersal's
    (<Groups><Group><PromotionItems><PromotionItem> with the deal terms on each item)."""
    out = []
    for _, el in etree.iterparse(io.BytesIO(unpack(data)), events=("end",), recover=True, huge_tree=True):
        if local(el.tag) != "promotion":
            continue
        f = fields(el)
        items: dict[str, bool] = {}
        clubs: set[str] = set()
        deep: dict[str, str] = {}  # first value of each deeper leaf (group or item level terms)
        for c in el.iter():
            t = local(c.tag)
            if t in ("item", "promotionitem"):
                cf = fields(c)
                code = cf.get("itemcode", "").strip()
                if code:
                    items[code] = items.get(code, False) or bool(boolish(cf.get("isgiftitem")))
                for k, v in cf.items():
                    if v:
                        deep.setdefault(k, v)
            elif t == "clubid" and (c.text or "").strip():
                m = re.match(r"\s*(\d+)", c.text)
                clubs.add(m.group(1) if m else c.text.strip())
            elif len(c) == 0 and c is not el and (c.text or "").strip():
                deep.setdefault(t, c.text.strip())
        el.clear()
        g = lambda k: f.get(k) or deep.get(k)  # noqa: E731
        pid = f.get("promotionid")
        desc = f.get("promotiondescription")
        end = il_time(f.get("promotionenddatetime")) or il_time(f.get("promotionenddate"), f.get("promotionendhour"))
        start = il_time(f.get("promotionstartdatetime")) or il_time(f.get("promotionstartdate"), f.get("promotionstarthour"))
        if not pid or not items or (desc and "טסט" in desc):
            continue
        if end and dt.date.fromisoformat(end[:10]) < today:
            continue
        intg = lambda k: int(g(k)) if (g(k) or "").isdigit() else None  # noqa: E731
        out.append({
            "promotion_id": pid, "description": desc, "starts_at": start, "ends_at": end,
            "reward_type": intg("rewardtype"), "discount_type": intg("discounttype"),
            "discount_rate": num(g("discountrate")), "discounted_price": num(g("discountedprice")),
            "discounted_price_per_unit": num(g("discountedpricepermida")),
            "min_qty": num(g("minqty")), "max_qty": num(g("maxqty")),
            "min_purchase_amount": num(g("minpurchaseamnt") or g("minpurchaseamount")),
            "club_ids": sorted(clubs), "allow_multiple": boolish(f.get("allowmultiplediscounts")),
            "is_coupon": boolish(f.get("additionaliscoupon")), "remarks": f.get("remarks") or None,
            "items": list(items.items()),
        })
    return out


# ---------- sources ----------

@dataclass
class FileRef:
    name: str
    url: str
    stamp: str  # yyyymmddhhmm from the file name, for ordering


@dataclass
class Shufersal:
    chain_id: str = "7290027600007"
    slug: str = "shufersal"
    name: str = "Shufersal"
    name_he: str = "שופרסל"
    base: str = "https://prices.shufersal.co.il"
    cats: dict = field(default_factory=lambda: {"stores": 5, "prices": 2, "promos": 4})

    def list(self, kind: str, store_id: str | None = None) -> list[FileRef]:
        q = f"catID={self.cats[kind]}" + (f"&storeId={store_id}" if store_id else "")
        doc = html.fromstring(get(f"{self.base}/FileObject/UpdateCategory?{q}", timeout=60).content)
        refs = []
        for a in doc.xpath("//tr//a[@href]"):
            href = a.get("href")
            m = re.search(r"/([A-Za-z]+\d{13}[-\d]*)\.(?:gz|xml|zip)", href)
            if not m or "blob.core.windows.net" not in href:
                continue
            stamp = re.findall(r"(\d{8})-?(\d{4,6})", m.group(1))
            refs.append(FileRef(m.group(1), href, "".join(stamp[-1])[:12] if stamp else ""))
        return sorted(refs, key=lambda r: r.stamp, reverse=True)

    def stores(self) -> list[dict]:
        refs = self.list("stores")
        if not refs:
            raise RuntimeError("Shufersal: no store file listed")
        return parse_stores(get(refs[0].url).content)

    def newest(self, kind: str, store_id: str) -> FileRef | None:
        refs = [r for r in self.list(kind, store_id) if r.name.lower().startswith("pricefull" if kind == "prices" else "promofull")]
        return refs[0] if refs else None


SOURCES = {"shufersal": Shufersal()}


# ---------- database ----------

def connect():
    import psycopg

    url = os.environ["DATABASE_URL"]
    return psycopg.connect(url, autocommit=False, connect_timeout=30, application_name="prices-loader")


SQL_UPSERT_STORES = """
insert into prices.stores as s (chain_id, store_id, sub_chain_id, sub_chain_name, name, address, city, city_code, zip, store_type, tracked)
select %(chain_id)s, x.store_id, x.sub_chain_id, x.sub_chain_name, x.name, x.address, x.city, x.city_code, x.zip, x.store_type,
       coalesce(x.city_code, '') = any(%(cities)s) or coalesce(x.city, '') = any(%(cities)s)
from jsonb_to_recordset(%(rows)s::jsonb) as x(store_id text, sub_chain_id text, sub_chain_name text, name text, address text,
     city text, city_code text, zip text, store_type text)
on conflict (chain_id, store_id) do update set sub_chain_id = excluded.sub_chain_id, sub_chain_name = excluded.sub_chain_name,
  name = excluded.name, address = excluded.address, city = excluded.city, city_code = excluded.city_code, zip = excluded.zip,
  store_type = excluded.store_type, seen_at = now(), updated_at = now()
"""


def load_store_prices(conn, chain_id: str, store_id: str, ref: FileRef, rows: list[dict]):
    item_cols = ["item_code", "item_type", "name", "manufacturer", "country", "description", "unit_qty", "quantity",
                 "unit_of_measure", "is_weighted", "qty_in_package"]
    price_cols = ["item_code", "price", "unit_price", "allow_discount", "price_updated_at"]
    with conn.cursor() as cur:
        cur.execute("create temp table if not exists _items (like prices.items including defaults) on commit delete rows")
        cur.execute("create temp table if not exists _prices (item_code text, price numeric, unit_price numeric, allow_discount boolean, price_updated_at timestamptz) on commit delete rows")
        with cur.copy(f"copy _items (chain_id, {', '.join(item_cols)}) from stdin") as cp:
            for r in rows:
                cp.write_row([chain_id] + [r[c] for c in item_cols])
        cur.execute(
            f"insert into prices.items as i (chain_id, {', '.join(item_cols)}) select chain_id, {', '.join(item_cols)} from _items "
            "on conflict (chain_id, item_code) do update set "
            + ", ".join(f"{c} = excluded.{c}" for c in item_cols[1:])
            + ", updated_at = now() where (" + ", ".join(f"i.{c}" for c in item_cols[1:]) + ") is distinct from ("
            + ", ".join(f"excluded.{c}" for c in item_cols[1:]) + ")"
        )
        with cur.copy(f"copy _prices ({', '.join(price_cols)}) from stdin") as cp:
            for r in rows:
                cp.write_row([r[c] for c in price_cols])
        cur.execute("delete from prices.store_prices where chain_id = %s and store_id = %s", (chain_id, store_id))
        cur.execute(
            "insert into prices.store_prices (chain_id, store_id, item_code, price, unit_price, allow_discount, price_updated_at) "
            "select %s, %s, item_code, price, unit_price, allow_discount, price_updated_at from _prices",
            (chain_id, store_id),
        )
        cur.execute(
            "update prices.stores set prices_file = %s, prices_loaded_at = now(), item_count = %s where chain_id = %s and store_id = %s",
            (ref.name, len(rows), chain_id, store_id),
        )


def load_store_promos(conn, chain_id: str, store_id: str, ref: FileRef, promos: list[dict]):
    cols = ["promotion_id", "description", "starts_at", "ends_at", "reward_type", "discount_type", "discount_rate",
            "discounted_price", "discounted_price_per_unit", "min_qty", "max_qty", "min_purchase_amount", "club_ids",
            "allow_multiple", "is_coupon", "remarks", "item_count"]
    with conn.cursor() as cur:
        cur.execute("delete from prices.promotions where chain_id = %s and store_id = %s", (chain_id, store_id))
        with cur.copy(f"copy prices.promotions (chain_id, store_id, {', '.join(cols)}) from stdin") as cp:
            for p in promos:
                cp.write_row([chain_id, store_id] + [len(p["items"]) if c == "item_count" else p[c] for c in cols])
        with cur.copy("copy prices.promotion_items (chain_id, store_id, promotion_id, item_code, is_gift) from stdin") as cp:
            for p in promos:
                for code, gift in p["items"]:
                    cp.write_row([chain_id, store_id, p["promotion_id"], code, gift])
        cur.execute(
            "update prices.stores set promos_file = %s, promos_loaded_at = now(), promo_count = %s where chain_id = %s and store_id = %s",
            (ref.name, len(promos), chain_id, store_id),
        )


# ---------- run ----------

def run(args) -> int:
    started = now()
    today = dt.datetime.now(IL).date()
    summary: dict = {"chains": {}}
    conn = None if args.dry_run else connect()
    failures = 0
    for slug, src in SOURCES.items():
        if args.chain and slug not in args.chain:
            continue
        cs = summary["chains"].setdefault(slug, {"stores": 0, "loaded": 0, "skipped": 0, "failed": []})
        stores = src.stores()
        cs["stores"] = len(stores)
        if conn:
            with conn.cursor() as cur:
                cur.execute(
                    "insert into prices.chains (chain_id, slug, name, name_he) values (%s, %s, %s, %s) "
                    "on conflict (chain_id) do update set slug = excluded.slug, name = excluded.name, name_he = excluded.name_he",
                    (src.chain_id, slug, src.name, src.name_he),
                )
                cur.execute(SQL_UPSERT_STORES, {"chain_id": src.chain_id, "rows": json.dumps(stores), "cities": list(DEFAULT_TRACKED_CITIES)})
                cur.execute("select store_id, prices_file, promos_file from prices.stores where chain_id = %s and tracked order by store_id::int", (src.chain_id,))
                tracked = cur.fetchall()
            conn.commit()
        else:
            tracked = [(s["store_id"], None, None) for s in stores
                       if (s["city_code"] or "") in DEFAULT_TRACKED_CITIES or (s["city"] or "") in DEFAULT_TRACKED_CITIES]
        if args.limit:
            tracked = tracked[: args.limit]
        print(f"{slug}: {len(stores)} stores in the chain file, {len(tracked)} tracked", flush=True)
        for store_id, have_prices, have_promos in tracked:
            t0 = time.time()
            try:
                pref = src.newest("prices", store_id)
                mref = src.newest("promos", store_id)
                n_items = n_promos = n_promo_items = 0
                size = 0
                if pref and (args.force or pref.name != have_prices):
                    raw = get(pref.url).content
                    size += len(raw)
                    rows = parse_prices(raw)
                    n_items = len(rows)
                    if conn:
                        load_store_prices(conn, src.chain_id, store_id, pref, rows)
                if args.dry_run:
                    print(f"    newest: {pref and pref.name} / {mref and mref.name}", flush=True)
                if mref and (args.force or mref.name != have_promos):
                    raw = get(mref.url).content
                    size += len(raw)
                    promos = parse_promos(raw, today)
                    n_promos = len(promos)
                    n_promo_items = sum(len(p["items"]) for p in promos)
                    if args.dry_run and promos:
                        big = sorted(promos, key=lambda p: -len(p["items"]))[:3]
                        print("    biggest deals: " + "; ".join(f"{p['description']} ({len(p['items'])} items)" for p in big), flush=True)
                        print("    sample: " + json.dumps({k: v for k, v in promos[len(promos) // 2].items() if k != "items"}, ensure_ascii=False), flush=True)
                    if conn:
                        load_store_promos(conn, src.chain_id, store_id, mref, promos)
                if conn:
                    conn.commit()
                if n_items or n_promos:
                    cs["loaded"] += 1
                else:
                    cs["skipped"] += 1
                print(f"  store {store_id}: {n_items} prices, {n_promos} promos ({n_promo_items} promo items), "
                      f"{size / 1e6:.1f} MB downloaded, {time.time() - t0:.1f}s", flush=True)
            except Exception as e:  # keep going; one bad store shouldn't stop the rest
                failures += 1
                if conn:
                    conn.rollback()
                cs["failed"].append({"store_id": store_id, "error": str(e)[:300]})
                print(f"  store {store_id}: FAILED {e}", flush=True)
    if conn:
        with conn.cursor() as cur:
            cur.execute(
                "insert into prices.load_runs (started_at, finished_at, ok, summary) values (%s, now(), %s, %s::jsonb)",
                (started, failures == 0, json.dumps(summary)),
            )
        conn.commit()
        conn.close()
    print(json.dumps(summary, ensure_ascii=False))
    return 1 if failures and not any(c["loaded"] or c["skipped"] for c in summary["chains"].values()) else 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="download and parse only; no database")
    ap.add_argument("--chain", action="append", help="only this chain (repeatable)")
    ap.add_argument("--limit", type=int, help="only the first N tracked stores")
    ap.add_argument("--force", action="store_true", help="reload even when the newest file is already loaded")
    sys.exit(run(ap.parse_args()))
