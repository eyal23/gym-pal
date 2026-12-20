"""One-off probe: can a GitHub runner reach each chain's price files, and which stores are in Tel Aviv?"""
import gzip, io, json, re, sys, zipfile, ftplib, ssl, traceback
import requests
from lxml import etree, html

UA = {"User-Agent": "Mozilla/5.0 (price-transparency reader)"}
TLV = re.compile(r"תל[ -]?אביב|tel ?aviv", re.I)

def unpack(b):
    if b[:2] == b"\x1f\x8b":
        return gzip.decompress(b)
    if b[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(b)); return z.read(z.namelist()[0])
    return b

def show_stores(label, raw):
    data = unpack(raw)
    print(f"  [{label}] store file {len(data)} bytes; head: {data[:300]!r}")
    try:
        root = etree.fromstring(data)
    except Exception as e:
        print("  parse error", e); return
    stores = []
    for el in root.iter():
        tag = etree.QName(el).localname.lower() if isinstance(el.tag, str) else ""
        if tag in ("store", "branch"):
            d = {etree.QName(c).localname: (c.text or "").strip() for c in el if isinstance(c.tag, str)}
            stores.append(d)
    print(f"  stores parsed: {len(stores)}; keys: {list(stores[0].keys()) if stores else None}")
    tlv = [s for s in stores if any(TLV.search(v or "") for v in s.values())]
    print(f"  Tel Aviv stores: {len(tlv)}")
    for s in tlv[:60]:
        print("   ", json.dumps(s, ensure_ascii=False))

def shufersal():
    base = "https://prices.shufersal.co.il"
    r = requests.get(f"{base}/FileObject/UpdateCategory?catID=5", headers=UA, timeout=60)
    print(" status", r.status_code, len(r.text))
    links = [a for a in html.fromstring(r.content).xpath("//a/@href") if ".gz" in a or "blob" in a]
    print(" store links", links[:2])
    show_stores("shufersal", requests.get(links[0], headers=UA, timeout=120).content)
    r = requests.get(f"{base}/FileObject/UpdateCategory?catID=2", headers=UA, timeout=60)
    rows = html.fromstring(r.content).xpath("//tr")
    print(" pricefull rows on page 1:", len(rows))
    for tr in rows[1:4]:
        print("   ", [t.strip() for t in tr.xpath(".//td//text()") if t.strip()][:8])

def cerberus(user, pw=""):
    ftp = ftplib.FTP_TLS("url.retail.publishedprices.co.il", user, pw, timeout=60)
    ftp.trust_server_pasv_ipv4_address = True
    ftp.prot_p()
    names = ftp.nlst()
    print(f" {user}: {len(names)} files; sample {names[:3]}")
    st = sorted(n for n in names if n.lower().startswith("store"))
    pf = sorted(n for n in names if n.lower().startswith("pricefull"))
    print("  stores files", st[-2:], "pricefull count", len(pf), "latest", pf[-2:])
    if pf:
        ftp.voidcmd("TYPE I"); print("  pricefull size", ftp.size(pf[-1]))
    if st:
        buf = io.BytesIO(); ftp.retrbinary("RETR " + st[-1], buf.write); show_stores(user, buf.getvalue())
    ftp.quit()

def laib(edi):
    r = requests.get("https://laibcatalog.co.il/webapi/api/getbranches", params={"edi": edi}, headers=UA, timeout=60)
    print(" branches", r.status_code, r.text[:300])
    r = requests.get("https://laibcatalog.co.il/webapi/api/getfiles", params={"edi": edi}, headers=UA, timeout=120)
    files = r.json(); print(" files", len(files), files[:2])
    st = [f for f in files if f.get("fileType", "").lower().startswith("store")]
    if st:
        show_stores(f"laib {edi}", requests.get(f"https://laibcatalog.co.il/webapi/{edi}/{st[-1]['fileName']}", headers=UA, timeout=120).content)

def publishprice(infix):
    base = f"https://prices.{infix}.co.il"
    r = requests.get(base + "/", headers=UA, timeout=60)
    print(" status", r.status_code)
    scripts = html.fromstring(r.content).xpath("//script/text()")
    s = [x for x in scripts if "const files" in x][0]
    path = s.split("const path = ")[1].split(";")[0].strip().strip("'\"")
    files = json.loads(s.split("const files = ")[1].split("\n")[0].rstrip().rstrip(";"))
    print(" files", len(files), files[:2], "path", path)
    st = sorted([f for f in files if f["name"].lower().startswith("store")], key=lambda f: f["name"])
    if st:
        show_stores(infix, requests.get(f"{base}/{path}/{st[-1]['name']}", headers=UA, timeout=120).content)

for label, fn in [("Shufersal", shufersal),
                  ("Rami Levy", lambda: cerberus("RamiLevi")),
                  ("Yochananof", lambda: cerberus("yohananof")),
                  ("Osher Ad", lambda: cerberus("osherad")),
                  ("Tiv Taam", lambda: cerberus("TivTaam")),
                  ("Dor Alon / AM:PM", lambda: cerberus("doralon")),
                  ("Victory", lambda: laib("7290696200003")),
                  ("Mahsanei HaShuk", lambda: laib("7290661400001")),
                  ("Carrefour", lambda: publishprice("carrefour"))]:
    print(f"\n===== {label}")
    try:
        fn()
    except Exception:
        traceback.print_exc(limit=3, file=sys.stdout)
