#!/usr/bin/env python3
"""Shared core for the Janisour gallery.

Used by the local dev server (server.py) and the Vercel Python functions in
api/. Reads the cached catalogue built by scripts/catalog.py, applies the
editorial organisation (data/organization.json), serves the About content
(local JSON or Storyblok when STORYBLOK_TOKEN is set) and handles print
quotes/orders (Prodigi adapter when PRINT_PROVIDER=prodigi + PRODIGI_API_KEY,
otherwise a local "studio" request log).
"""
import json
import os
import random
import re
import string
import subprocess
import tempfile
import threading
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
IS_VERCEL = bool(os.environ.get("VERCEL"))
BASE = os.path.dirname(HERE) if os.path.basename(HERE) == "api" else HERE
DATA = os.path.join(BASE, "data")
CATALOG_PATH = os.path.join(DATA, "catalog.json")
ABOUT_PATH = os.path.join(DATA, "about.json")
ORG_PATH = os.path.join(DATA, "organization.json")
ADMINS_PATH = os.path.join(DATA, "admins.json")
PRINT_PRODUCTS_PATH = os.path.join(DATA, "print_products.json")
PRINT_ORDERS_PATH = ("/tmp/print_orders.json" if IS_VERCEL else os.path.join(DATA, "print_orders.json"))
PRINT_ORDERS_MAX = 200


def _load_dotenv():
    """Load .env.local (git-ignored) into the environment for local development."""
    path = os.path.join(BASE, ".env.local")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, val = line.partition("=")
                key, val = key.strip(), val.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = val
    except OSError:
        pass


_load_dotenv()

_LOCK = threading.Lock()
_CACHE = {}


# ------------------------------------------------------------------ helpers
def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _read_json(path, default=None):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def _write_json(path, payload):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0


def _cached_json(path, key, loader, default=None):
    m = _mtime(path)
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and hit[0] == m:
            return hit[1]
    value = loader() if callable(loader) else loader
    with _LOCK:
        _CACHE[key] = (m, value)
    return value


def curl_json(method, url, payload=None, headers=None, timeout=60, follow=False):
    """HTTP via curl (reliable in this sandbox). Returns (status, parsed_json)."""
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tf:
        if payload is not None:
            json.dump(payload, tf)
        body_path = tf.name
    with tempfile.NamedTemporaryFile(delete=False) as of:
        out_path = of.name
    cmd = ["curl", "-sSL", "-m", str(timeout), "-X", method, "-o", out_path, "-w", "%{http_code}"]
    if follow:
        cmd.append("-L")
    if method != "GET":
        cmd += ["-X", method]
    for k, v in (headers or {}).items():
        cmd += ["-H", "%s: %s" % (k, v)]
    if payload is not None:
        cmd += ["-H", "Content-Type: application/json", "--data-binary", "@" + body_path]
    cmd.append(url)
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout + 15)
        status = int(p.stdout.decode().strip() or "0") if p.returncode == 0 else 0
        raw = open(out_path, "rb").read() if os.path.exists(out_path) else b""
        try:
            data = json.loads(raw) if raw else None
        except Exception:
            data = {"raw": raw[:500].decode("utf-8", "replace")}
        return status, data
    except Exception as exc:
        return 0, {"error": str(exc)}
    finally:
        for p_ in (body_path, out_path):
            try:
                os.remove(p_)
            except OSError:
                pass


# ---------------------------------------------------------------- catalogue
def _load_catalog_base():
    return _read_json(CATALOG_PATH, {"meta": {}, "items": []})


def content_source():
    """Where editorial content comes from.

    storyblok -> STORYBLOK_TOKEN is set (hosted or local)
    local     -> data/*.json edited on the local dev server
    readonly  -> bundled data/*.json on a hosted deployment without a Storyblok token
    """
    if os.environ.get("STORYBLOK_TOKEN"):
        return "storyblok"
    return "local" if not IS_VERCEL else "readonly"


def _storyblok_ttl():
    try:
        return max(0, int(os.environ.get("STORYBLOK_CACHE_TTL", "60")))
    except ValueError:
        return 60


def _storyblok_story(slug):
    token = os.environ.get("STORYBLOK_TOKEN")
    if not token or not slug:
        return None
    region = os.environ.get("STORYBLOK_REGION", "api")  # api | us | eu
    version = os.environ.get("STORYBLOK_VERSION", "published")
    url = ("https://%s.storyblok.com/v2/cdn/stories/%s?token=%s&version=%s"
           % (region, slug, token, version))
    status, data = curl_json("GET", url, timeout=20, follow=True)
    if status != 200 or not isinstance(data, dict) or "story" not in data:
        return None
    return data["story"]


def _storyblok_cached(key, loader):
    ttl = _storyblok_ttl()
    now = time.time()
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and ttl and (now - hit[0]) < ttl:
            return hit[1]
    value = loader()
    if value is not None:
        with _LOCK:
            _CACHE[key] = (now, value)
    return value


def _sb_lines(value):
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    if not isinstance(value, str):
        return []
    return [ln.strip() for ln in re.split(r"\n+", value) if ln.strip()]


def _storyblok_organization():
    """Map the Storyblok `organisation` story onto data/organization.json shape."""
    slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
    story = _storyblok_story(slug) or (_storyblok_story("organization") if slug == "organisation" else None)
    if not story:
        return None
    c = story.get("content") or {}
    order = _sb_lines(c.get("collection_order"))
    hidden = _sb_lines(c.get("hidden_collections"))
    renames = {}
    for ln in _sb_lines(c.get("collection_renames")):
        for sep in ("|", "=>", "=", ":"):
            if sep in ln:
                k, _, v = ln.partition(sep)
                k, v = k.strip(), v.strip()
                if k and v:
                    renames[k] = v
                break
    def pick(value, allowed, default):
        return value if value in allowed else default
    sale = c.get("default_sale")
    if isinstance(sale, str):
        sale = sale.strip().lower() in ("true", "1", "yes", "on")
    org = {
        "collection_order": order,
        "collection_renames": renames,
        "hidden_collections": hidden,
        "default_filter": {
            "platform": pick(c.get("default_platform"), {"all", "objkt", "transient"}, "all"),
            "collection": str(c.get("default_collection") or "all").strip() or "all",
            "sort": pick(c.get("default_sort"), {"newest", "oldest", "az", "price_asc", "price_desc"}, "newest"),
            "sale": bool(sale),
        },
        "updated_at": story.get("published_at") or story.get("updated_at") or now_iso(),
        "source": "storyblok",
        "admin_tezos": _sb_lines(c.get("admin_tezos")),
        "admin_ethereum": [a.lower() for a in _sb_lines(c.get("admin_ethereum"))],
    }
    return org


def get_organization():
    if content_source() == "storyblok":
        sb = _storyblok_cached("sb_org", _storyblok_organization)
        if sb is not None:
            org = dict(sb)
            org.setdefault("collection_order", [])
            org.setdefault("collection_renames", {})
            org.setdefault("hidden_collections", [])
            org.setdefault("default_filter", {"platform": "all", "collection": "all", "sale": False, "sort": "newest"})
            return org
    org = _read_json(ORG_PATH, {}) or {}
    org.setdefault("collection_order", [])
    org.setdefault("collection_renames", {})
    org.setdefault("hidden_collections", [])
    org.setdefault("default_filter", {"platform": "all", "collection": "all", "sale": False, "sort": "newest"})
    org.setdefault("source", "local")
    return org


def get_catalog():
    """Catalogue with editorial overrides (hidden / renamed / reordered collections)."""
    base = _cached_json(CATALOG_PATH, "catalog_base", _load_catalog_base)
    if content_source() == "storyblok":
        org = get_organization()
    else:
        org = _cached_json(ORG_PATH, "org", get_organization)
    hidden = set(org.get("hidden_collections") or [])
    renames = org.get("collection_renames") or {}
    order = org.get("collection_order") or []

    items = []
    for it in base.get("items", []):
        slug = it.get("collection_slug")
        if slug in hidden:
            continue
        if slug in renames and renames[slug]:
            it = dict(it)
            it["collection"] = renames[slug]
        items.append(it)

    meta = dict(base.get("meta") or {})
    cols = []
    for c in meta.get("collections", []):
        slug = c.get("slug")
        if slug in hidden:
            continue
        c = dict(c)
        if slug in renames and renames[slug]:
            c["name"] = renames[slug]
        cols.append(c)
    # editorial order first, the rest by count
    idx = {slug: i for i, slug in enumerate(order)}
    cols.sort(key=lambda c: (idx.get(c["slug"], 10_000), -c.get("count", 0), c.get("name", "").lower()))
    meta["collections"] = cols
    totals = dict(meta.get("totals") or {})
    totals["works"] = len(items)
    totals["collections"] = len(cols)
    totals["for_sale"] = sum(1 for i in items if i.get("listing"))
    totals["objkt"] = sum(1 for i in items if i.get("platform") == "objkt")
    totals["transient"] = sum(1 for i in items if i.get("platform") == "transient")
    meta["totals"] = totals
    meta["organization"] = {
        "collection_order": order,
        "collection_renames": renames,
        "hidden_collections": sorted(hidden),
        "default_filter": org.get("default_filter") or {},
    }
    return {"meta": meta, "items": items}


def find_item(uid):
    for it in _cached_json(CATALOG_PATH, "catalog_base", _load_catalog_base).get("items", []):
        if it.get("uid") == uid:
            return it
    return None


# -------------------------------------------------------------------- about
SPACE_RE = re.compile(r"\s+")


def _richtext_paragraphs(node, out=None):
    """Extract plain-text paragraphs from a Storyblok rich-text doc."""
    if out is None:
        out = []
    if isinstance(node, list):
        for n in node:
            _richtext_paragraphs(n, out)
        return out
    if not isinstance(node, dict):
        return out
    if node.get("type") == "paragraph":
        text = "".join(_richtext_paragraphs(c, []) if isinstance(c, dict) and c.get("type") == "text" else "" for c in node.get("content", []))
        text = SPACE_RE.sub(" ", text).strip()
        if text:
            out.append(text)
        return out
    if node.get("type") == "text":
        return [node.get("text", "")]
    for c in node.get("content", []) or []:
        _richtext_paragraphs(c, out)
    return out


def _storyblok_about():
    story = _storyblok_story(os.environ.get("STORYBLOK_ABOUT_SLUG", "about"))
    if not story:
        return None
    content = story.get("content") or {}
    about = {
        "title": content.get("title") or "About",
        "name": content.get("name") or "Janis",
        "handle": content.get("handle") or "janisour33",
        "tagline": content.get("tagline") or "",
        "paragraphs": [],
        "links": [],
        "contact": content.get("contact") or "",
        "footer": content.get("footer") or "",
        "updated_at": story.get("published_at") or story.get("updated_at") or now_iso(),
        "source": "storyblok",
    }
    paras = content.get("paragraphs")
    if isinstance(paras, str) and paras.strip():
        about["paragraphs"] = [p.strip() for p in re.split(r"\n\s*\n", paras.strip()) if p.strip()]
    elif content.get("body"):
        about["paragraphs"] = [p for p in _richtext_paragraphs(content["body"]) if p]
    links = content.get("links")
    if isinstance(links, list):
        for l in links:
            if isinstance(l, dict) and str(l.get("url", "")).strip().startswith("http"):
                about["links"].append({"label": l.get("label") or l["url"], "url": l["url"].strip()})
    elif isinstance(content.get("link"), dict) and str(content["link"].get("url", "")).startswith("http"):
        about["links"].append({"label": content["link"].get("label") or content["link"].get("cached_url"), "url": content["link"].get("url")})
    return about


def get_about():
    sb = _storyblok_cached("sb_about", _storyblok_about)
    if sb:
        sb = dict(sb)
        sb["editable"] = False
        sb["storyblok"] = True
        sb["saved"] = "storyblok"
        return sb
    about = _cached_json(ABOUT_PATH, "about", lambda: _read_json(ABOUT_PATH, {})) or {}
    about = dict(about)
    about["source"] = "local"
    about["editable"] = content_source() == "local"
    about["storyblok"] = False
    about["saved"] = content_source()
    return about


# -------------------------------------------------------------------- admin
def _env_list(name):
    return [x.strip() for x in (os.environ.get(name) or "").split(",") if x.strip()]


def get_admin_config():
    """Editor wallet allowlist + content source info for the /admin shortcut.

    Allowlist sources, merged in order: Storyblok organisation story fields
    `admin_tezos` / `admin_ethereum` (so admins can add other admins by editing
    the story), then data/admins.json, then ADMIN_TEZ / ADMIN_EVM env vars.
    """
    file_cfg = _read_json(ADMINS_PATH, {}) or {}
    sb_tez, sb_evm = [], []
    if content_source() == "storyblok":
        sb_org = _storyblok_cached("sb_org", _storyblok_organization) or {}
        sb_tez = sb_org.get("admin_tezos") or []
        sb_evm = sb_org.get("admin_ethereum") or []
    tez = (list(sb_tez)
           + [str(a).strip() for a in (file_cfg.get("tezos") or []) if str(a).strip()]
           + _env_list("ADMIN_TEZ"))
    evm = (list(sb_evm)
           + [str(a).strip().lower() for a in (file_cfg.get("ethereum") or []) if str(a).strip()]
           + [a.lower() for a in _env_list("ADMIN_EVM")])
    source = content_source()
    space = os.environ.get("STORYBLOK_SPACE_ID") or "297555447568250"
    return {
        "tezos": list(dict.fromkeys(tez)),
        "ethereum": list(dict.fromkeys(evm)),
        "backend": source,
        "writable": source == "local",
        "auth_required": False,
        "authed": True,
        "storyblok": source == "storyblok",
        "storyblok_space": space if source == "storyblok" else "",
        "storyblok_editor": ("https://app.storyblok.com/#!/me/spaces/%s/stories" % space) if source == "storyblok" else "",
        "print_provider": os.environ.get("PRINT_PROVIDER") or "studio",
    }


def save_about(payload):
    if not isinstance(payload, dict):
        return False, "Expected a JSON object."
    source = content_source()
    if source == "storyblok":
        return False, "Content is managed in Storyblok — edit the About story there."
    if source == "readonly":
        return False, "This deployment is read-only. Set STORYBLOK_TOKEN to manage content in Storyblok."
    current = _read_json(ABOUT_PATH, {}) or {}
    for key in ("title", "name", "handle", "tagline", "contact", "footer"):
        if key in payload and isinstance(payload[key], str):
            current[key] = payload[key].strip()[:4000]
    if "paragraphs" in payload:
        paras = payload["paragraphs"]
        if isinstance(paras, str):
            paras = [p.strip() for p in re.split(r"\n\s*\n", paras) if p.strip()]
        if isinstance(paras, list):
            current["paragraphs"] = [str(p).strip()[:4000] for p in paras if str(p).strip()]
    if "links" in payload and isinstance(payload["links"], list):
        links = []
        for l in payload["links"]:
            if isinstance(l, dict) and str(l.get("url", "")).strip().startswith("http"):
                links.append({"label": str(l.get("label", "")).strip()[:120] or l["url"], "url": l["url"].strip()[:500]})
        current["links"] = links
    current["updated_at"] = now_iso()
    _write_json(ABOUT_PATH, current)
    with _LOCK:
        _CACHE.pop("about", None)
    return True, get_about()


def save_organization(payload):
    if not isinstance(payload, dict):
        return False, "Expected a JSON object."
    source = content_source()
    if source == "storyblok":
        return False, "Organisation is managed in Storyblok — edit the organisation story there."
    if source == "readonly":
        return False, "This deployment is read-only. Set STORYBLOK_TOKEN to manage content in Storyblok."
    base = get_catalog()
    valid_slugs = {c["slug"] for c in base["meta"]["collections"]}
    all_slugs = {c["slug"] for c in (_read_json(CATALOG_PATH, {}).get("meta", {}).get("collections") or [])}
    org = get_organization()
    if "collection_order" in payload and isinstance(payload["collection_order"], list):
        order = [s for s in payload["collection_order"] if isinstance(s, str) and s in all_slugs]
        # append any collections the editor never saw, preserving their relative order
        for s in (c["slug"] for c in base["meta"]["collections"]):
            if s not in order and s not in (payload.get("hidden_collections") or []):
                order.append(s)
        org["collection_order"] = order
    if "hidden_collections" in payload and isinstance(payload["hidden_collections"], list):
        org["hidden_collections"] = [s for s in payload["hidden_collections"] if isinstance(s, str) and s in all_slugs]
    if "collection_renames" in payload and isinstance(payload["collection_renames"], dict):
        org["collection_renames"] = {
            k: str(v).strip()[:80] for k, v in payload["collection_renames"].items()
            if isinstance(k, str) and k in all_slugs and str(v).strip()
        }
    if "default_filter" in payload and isinstance(payload["default_filter"], dict):
        df = org.get("default_filter") or {}
        for key, allowed in (("platform", {"all", "objkt", "transient"}),
                             ("sort", {"newest", "oldest", "az", "price_asc", "price_desc"})):
            if payload["default_filter"].get(key) in allowed:
                df[key] = payload["default_filter"][key]
        if isinstance(payload["default_filter"].get("sale"), bool):
            df["sale"] = payload["default_filter"]["sale"]
        if payload["default_filter"].get("collection") in all_slugs or payload["default_filter"].get("collection") == "all":
            df["collection"] = payload["default_filter"]["collection"]
        org["default_filter"] = df
    org["updated_at"] = now_iso()
    _write_json(ORG_PATH, org)
    with _LOCK:
        _CACHE.pop("org", None)
    return True, get_organization()


# -------------------------------------------------------------------- print
def get_print_options():
    return _cached_json(PRINT_PRODUCTS_PATH, "print_products",
                        lambda: _read_json(PRINT_PRODUCTS_PATH, {})) or {}


def _print_lookup(opts, size_id, paper_id, country_code):
    size = next((s for s in opts.get("sizes", []) if s.get("id") == size_id), None)
    paper = next((p for p in opts.get("papers", []) if p.get("id") == paper_id), None)
    country = next((c for c in opts.get("countries", []) if c.get("code") == country_code), None)
    return size, paper, country


def quote_print(payload):
    opts = get_print_options()
    payload = payload or {}
    uid = payload.get("uid")
    item = find_item(uid) if uid else None
    if not item:
        return {"ok": False, "error": "Unknown artwork."}
    if not item.get("image"):
        return {"ok": False, "error": "This artwork has no cached image to print."}
    size, paper, country = _print_lookup(opts, payload.get("size"), payload.get("paper"), payload.get("country") or "US")
    if not size or not paper:
        return {"ok": False, "error": "Choose a size and paper."}
    if not country:
        country = next((c for c in opts.get("countries", [])), {"code": "OTHER", "label": "Rest of world", "shipping": 24})
    try:
        qty = int(payload.get("qty") or 1)
    except Exception:
        qty = 1
    qty = max(1, min(10, qty))
    unit = float(size.get("base", 0)) + float(paper.get("add", 0))
    subtotal = round(unit * qty, 2)
    shipping = round(float(country.get("shipping", 0)) + (qty - 1) * 4.0, 2)
    total = round(subtotal + shipping, 2)
    return {
        "ok": True,
        "quote": {
            "uid": uid,
            "name": item.get("name"),
            "image": (item.get("image") or {}).get("detail"),
            "size": size.get("id"), "size_label": size.get("label"),
            "paper": paper.get("id"), "paper_label": paper.get("label"),
            "qty": qty,
            "unit_price": round(unit, 2),
            "subtotal": subtotal,
            "shipping": shipping,
            "total": total,
            "currency": opts.get("currency", "USD"),
            "country": country.get("code"),
            "country_label": country.get("label"),
            "production": "on demand · 5–8 business days + shipping",
        },
    }


def _order_reference():
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(5))
    return "JP-%s-%s" % (stamp, suffix)


def _public_asset_url(item):
    base = (os.environ.get("PUBLIC_BASE_URL") or "").rstrip("/")
    if not base:
        return None
    rel = (item.get("image") or {}).get("detail") or ""
    if not rel:
        return None
    return base + "/" + rel.lstrip("/")


def _submit_prodigi(order, item, size, paper):
    api_key = os.environ.get("PRODIGI_API_KEY")
    if not api_key:
        return None, "PRODIGI_API_KEY is not set"
    if order["customer"].get("country") == "OTHER":
        return None, "Choose a specific country for print orders (or add yours to data/print_products.json)."
    asset_url = _public_asset_url(item)
    if not asset_url:
        return None, "PUBLIC_BASE_URL is not set (needed so the lab can fetch the print file)"
    sku_map = size.get("prodigi_sku") or {}
    sku = sku_map.get(paper.get("id")) if isinstance(sku_map, dict) else sku_map
    if not sku:
        return None, "No Prodigi SKU configured for this size/paper in data/print_products.json"
    cust = order["customer"]
    body = {
        "shippingMethod": "Standard",
        "recipient": {
            "name": cust.get("name"),
            "emailAddress": cust.get("email"),
            "address": {
                "line1": cust.get("address1"),
                "line2": cust.get("address2") or "",
                "townOrCity": cust.get("city"),
                "stateOrCounty": cust.get("region") or "",
                "postalOrZipCode": cust.get("postal"),
                "countryCode": cust.get("country"),
            },
        },
        "items": [{
            "sku": sku,
            "copies": order["qty"],
            "sizing": "FitPrintSizeToParcel",
            "asset": {"printArea": "default", "url": asset_url},
        }],
        "metadata": {"orderReference": order["order_id"], "artist": "Janis"},
    }
    endpoint = os.environ.get("PRODIGI_API_BASE", "https://api.prodigi.com/v4.0").rstrip("/") + "/orders"
    status, data = curl_json("POST", endpoint, payload=body, headers={"X-API-Key": api_key}, timeout=45)
    if status in (200, 201) and isinstance(data, dict):
        provider_id = (data.get("order") or {}).get("id") or data.get("id")
        return provider_id or "submitted", None
    msg = ""
    if isinstance(data, dict):
        msg = data.get("message") or (data.get("outcome") if isinstance(data.get("outcome"), str) else "") or json.dumps(data)[:200]
    return None, "Print provider rejected the order (HTTP %s): %s" % (status, msg)


def order_print(payload):
    payload = payload or {}
    q = quote_print(payload)
    if not q.get("ok"):
        return q
    quote = q["quote"]
    cust_in = payload.get("customer") or {}
    customer = {
        "name": str(cust_in.get("name") or "").strip()[:120],
        "email": str(cust_in.get("email") or "").strip()[:160],
        "address1": str(cust_in.get("address1") or "").strip()[:200],
        "address2": str(cust_in.get("address2") or "").strip()[:200],
        "city": str(cust_in.get("city") or "").strip()[:120],
        "region": str(cust_in.get("region") or "").strip()[:120],
        "postal": str(cust_in.get("postal") or "").strip()[:40],
        "country": quote["country"],
    }
    missing = [k for k in ("name", "email", "address1", "city", "postal") if not customer[k]]
    if missing:
        return {"ok": False, "error": "Missing delivery details: " + ", ".join(missing)}
    if "@" not in customer["email"]:
        return {"ok": False, "error": "Please enter a valid email address."}
    item = find_item(quote["uid"])
    opts = get_print_options()
    size, paper, _ = _print_lookup(opts, quote["size"], quote["paper"], "US")
    order = {
        "order_id": _order_reference(),
        "created_at": now_iso(),
        "uid": quote["uid"],
        "artwork": quote["name"],
        "size": quote["size"], "size_label": quote["size_label"],
        "paper": quote["paper"], "paper_label": quote["paper_label"],
        "qty": quote["qty"],
        "subtotal": quote["subtotal"], "shipping": quote["shipping"], "total": quote["total"],
        "currency": quote["currency"],
        "customer": customer,
        "status": "request_received",
        "mode": "studio",
        "provider_order_id": None,
    }
    mode = (os.environ.get("PRINT_PROVIDER") or "studio").lower()
    if mode == "prodigi":
        provider_id, err = _submit_prodigi(order, item, size, paper)
        if err:
            return {"ok": False, "error": err}
        order["mode"] = "prodigi"
        order["status"] = "submitted_to_provider"
        order["provider_order_id"] = provider_id
    # persist (append) locally / in /tmp on Vercel
    try:
        existing = _read_json(PRINT_ORDERS_PATH, []) or []
        if not isinstance(existing, list):
            existing = []
        existing.append(order)
        existing = existing[-PRINT_ORDERS_MAX:]
        _write_json(PRINT_ORDERS_PATH, existing)
    except Exception as exc:  # pragma: no cover
        order["persist_error"] = str(exc)[:200]
    if order["mode"] == "prodigi":
        message = ("Order placed with our print partner. Reference %s — keep it for any questions."
                   % order["order_id"])
    else:
        message = ("Print request received — reference %s. The print lab is not connected to this deployment yet, "
                   "so no payment has been taken; we will follow up by email." % order["order_id"])
    return {
        "ok": True,
        "mode": order["mode"],
        "status": order["status"],
        "order_id": order["order_id"],
        "provider_order_id": order["provider_order_id"],
        "total": order["total"],
        "currency": order["currency"],
        "message": message,
    }


def list_print_orders():
    if IS_VERCEL:
        return []
    return list(reversed(_read_json(PRINT_ORDERS_PATH, []) or []))[:50]


# ---------------------------------------------------------------- refresh job
_REFRESH = {"running": False, "started_at": None, "finished_at": None, "log": "", "error": None}


def refresh_catalog_async():
    """Re-run scripts/catalog.py in the background (local dev only)."""
    if IS_VERCEL:
        return {"ok": False, "error": "Read-only deployment: re-run `python3 scripts/catalog.py` and redeploy."}
    with _LOCK:
        if _REFRESH["running"]:
            return {"ok": True, "running": True, "started_at": _REFRESH["started_at"]}
        _REFRESH.update({"running": True, "started_at": now_iso(), "finished_at": None, "log": "", "error": None})

    def run():
        try:
            script = os.path.join(BASE, "scripts", "catalog.py")
            p = subprocess.run(["python3", script], capture_output=True, timeout=1800, cwd=BASE)
            with _LOCK:
                _REFRESH["log"] = (p.stdout.decode("utf-8", "replace") + p.stderr.decode("utf-8", "replace"))[-4000:]
                _REFRESH["error"] = None if p.returncode == 0 else ("catalogue script exited %s" % p.returncode)
        except Exception as exc:
            with _LOCK:
                _REFRESH["error"] = str(exc)[:300]
        finally:
            with _LOCK:
                _REFRESH["running"] = False
                _REFRESH["finished_at"] = now_iso()
                _CACHE.pop("catalog_base", None)
                _CACHE.pop("catalog", None)

    threading.Thread(target=run, daemon=True).start()
    return {"ok": True, "running": True, "started_at": _REFRESH["started_at"]}


def refresh_status():
    with _LOCK:
        return dict(_REFRESH)
