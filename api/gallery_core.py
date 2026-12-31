#!/usr/bin/env python3
"""Shared core for the Janisour gallery.

Used by the local dev server (server.py) and the Vercel Python functions in
api/. Reads the cached catalogue built by scripts/catalog.py, applies the
editorial organisation (data/organization.json), serves the About content
(local JSON or Storyblok when STORYBLOK_TOKEN is set) and handles print
quotes/orders (Prodigi adapter when PRINT_PROVIDER=prodigi + PRODIGI_API_KEY,
otherwise a local "studio" request log).
"""
import base64
import copy
import hashlib
import hmac
import html
import json
import math
import os
import random
import secrets
import re
import string
import subprocess
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
IS_VERCEL = bool(os.environ.get("VERCEL"))
BASE = os.path.dirname(HERE) if os.path.basename(HERE) == "api" else HERE
DATA = os.path.join(BASE, "data")
CATALOG_PATH = os.path.join(DATA, "catalog.json")
ABOUT_PATH = os.path.join(DATA, "about.json")
ORG_PATH = os.path.join(DATA, "organization.json")
ADMINS_PATH = os.path.join(DATA, "admins.json")
ROOMS_PATH = os.path.join(DATA, "rooms.json")
HANDOFF_TICKS_PATH = os.path.join(DATA, "handoff_ticks.json")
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
TEZOS_BURN_ADDRESSES = {"tz1burnburnburnburnburnburnburjAYjjX"}


def _normalize_catalog_item(it):
    """Objkt's holders list includes the Tezos burn address and zero-balance
    creator rows. Exclude both so owners matches objkt (0 owners = burned)."""
    if not isinstance(it, dict):
        return it
    hs = it.get("holders")
    if not isinstance(hs, list) or not hs:
        return it
    burn_qty = 0
    real = []
    for h in hs:
        if not isinstance(h, dict):
            continue
        try:
            qty = int(h.get("quantity") or 0)
        except (TypeError, ValueError):
            qty = 0
        if h.get("address") in TEZOS_BURN_ADDRESSES:
            burn_qty += qty
        elif qty > 0:
            real.append({"address": h.get("address"), "quantity": qty})
    if len(real) == len(hs) and not burn_qty and it.get("owners") == len(real):
        return it
    it = dict(it)
    it["holders"] = real
    it["owners"] = len(real)
    if len(real) == 0 and burn_qty > 0:
        it["burned"] = True
    return it


def _is_burned_work(it):
    if not isinstance(it, dict):
        return False
    if it.get("burned"):
        return True
    hs = it.get("holders")
    if not isinstance(hs, list) or not hs:
        return False
    has_burn = False
    for h in hs:
        if not isinstance(h, dict):
            continue
        try:
            qty = int(h.get("quantity") or 0)
        except (TypeError, ValueError):
            qty = 0
        if h.get("address") in TEZOS_BURN_ADDRESSES and qty > 0:
            has_burn = True
        elif h.get("address") not in TEZOS_BURN_ADDRESSES and qty > 0:
            return False
    return has_burn


def _load_catalog_base():
    data = _read_json(CATALOG_PATH, {"meta": {}, "items": []})
    items = data.get("items")
    if isinstance(items, list):
        data["items"] = [_normalize_catalog_item(it) for it in items]
    return data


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


def _hl_slug(value, fallback="highlight"):
    s = re.sub(r"[^a-z0-9]+", "-", str(value or "").lower()).strip("-")[:60]
    return s or fallback


def _hl_safe_url(url, allow_relative=True):
    u = str(url or "").strip()
    if not u:
        return ""
    if allow_relative and u.startswith("/") and not u.startswith("//"):
        return u[:600]
    if re.match(r"^https?://", u, re.I):
        return u[:600]
    return ""


def _clean_highlight_translations(raw):
    """Normalise per-language highlight overrides: {ko: {title, date, short,
    description, photos:[{caption}], videos:[{caption}], quotes:[{text,
    attribution}], links:[{label}]}, fa: {...}}. Empty translated fields fall
    back to the English base fields at render time."""
    if isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return {}
        try:
            raw = json.loads(raw)
        except Exception:
            return {}
    if not isinstance(raw, dict):
        return {}
    out = {}
    for lang in ("ko", "fa"):
        tr = raw.get(lang)
        if not isinstance(tr, dict):
            continue
        item = {}
        for field, lim in (("title", 160), ("date", 80), ("short", 280), ("description", 8000)):
            val = str(tr.get(field) or "").strip()
            if val:
                item[field] = val[:lim]
        # caption arrays keep index alignment with the base photos/videos
        for kind, lim in (("photos", 160), ("videos", 160)):
            src = tr.get(kind)
            if not isinstance(src, list):
                continue
            arr, last = [], -1
            for idx, ent in enumerate(src[:24 if kind == "photos" else 8]):
                if isinstance(ent, str):
                    cap = ent.strip()[:lim]
                elif isinstance(ent, dict):
                    cap = str(ent.get("caption") or "").strip()[:lim]
                else:
                    cap = ""
                arr.append({"caption": cap})
                if cap:
                    last = idx
            if last >= 0:
                item[kind] = arr[:last + 1]
        # quotes keep index alignment
        srcq = tr.get("quotes")
        if isinstance(srcq, list):
            arr, last = [], -1
            for idx, qt in enumerate(srcq[:30]):
                if isinstance(qt, dict):
                    txt = str(qt.get("text") or "").strip()[:1000]
                    att = str(qt.get("attribution") or "").strip()[:160]
                else:
                    txt, att = "", ""
                arr.append({"text": txt, "attribution": att})
                if txt or att:
                    last = idx
            if last >= 0:
                item["quotes"] = arr[:last + 1]
        # link labels keep index alignment
        srcl = tr.get("links")
        if isinstance(srcl, list):
            arr, last = [], -1
            for idx, ln in enumerate(srcl[:8]):
                lab = str((ln.get("label") if isinstance(ln, dict) else "") or "").strip()[:120]
                arr.append({"label": lab})
                if lab:
                    last = idx
            if last >= 0:
                item["links"] = arr[:last + 1]
        if item:
            out[lang] = item
    return out


def _clean_highlights(raw):
    """Validate / normalise the highlights list (stored as bloks in Storyblok)."""
    if not isinstance(raw, list):
        return []
    out, seen = [], set()
    for item in raw[:60]:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:160]
        if not title:
            continue
        slug = _hl_slug(item.get("slug") or title)
        if slug in seen:
            n = 2
            while "%s-%d" % (slug, n) in seen:
                n += 1
            slug = "%s-%d" % (slug, n)
        seen.add(slug)
        photos = []
        for ph in (item.get("photos") or [])[:24]:
            if isinstance(ph, dict):
                url = _hl_safe_url(ph.get("url"))
                if url:
                    photos.append({"url": url, "caption": str(ph.get("caption") or "").strip()[:160]})
        videos = []
        for vd in (item.get("videos") or [])[:8]:
            if isinstance(vd, dict):
                vurl = _hl_safe_url(vd.get("url"))
                if vurl:
                    videos.append({"url": vurl, "caption": str(vd.get("caption") or "").strip()[:160]})
        quotes = []
        for qt in (item.get("quotes") or [])[:30]:
            if isinstance(qt, dict):
                text = str(qt.get("text") or "").strip()[:1000]
                if text:
                    quotes.append({"text": text, "attribution": str(qt.get("attribution") or "").strip()[:160]})
        links = []
        for ln in (item.get("links") or [])[:8]:
            if isinstance(ln, dict):
                url = _hl_safe_url(ln.get("url"), allow_relative=False)
                if url:
                    links.append({"label": str(ln.get("label") or "").strip()[:120] or url, "url": url})
        out.append({
            "slug": slug,
            "title": title,
            "date": str(item.get("date") or "").strip()[:80],
            "short": str(item.get("short") or "").strip()[:280],
            "description": str(item.get("description") or "").strip()[:8000],
            "photos": photos,
            "videos": videos,
            "quotes": quotes,
            "links": links,
            "translations": _clean_highlight_translations(item.get("translations")),
        })
    return out


def _sb_highlights_from_bloks(bloks):
    raw = []
    for b in (bloks or []):
        if not isinstance(b, dict):
            continue
        if b.get("component") and b.get("component") != "highlight":
            continue
        photos = []
        for line in _sb_lines(b.get("photos")):
            url, sep, cap = line.partition("|")
            photos.append({"url": url.strip(), "caption": cap.strip() if sep else ""})
        videos = []
        for line in _sb_lines(b.get("videos")):
            url, sep, cap = line.partition("|")
            videos.append({"url": url.strip(), "caption": cap.strip() if sep else ""})
        quotes = []
        for line in _sb_lines(b.get("quotes")):
            text, sep, attr = line.partition("|")
            quotes.append({"text": text.strip(), "attribution": attr.strip() if sep else ""})
        links = []
        for line in _sb_lines(b.get("links")):
            label, sep, url = line.partition("|")
            if not sep:
                label, url = "", label
            links.append({"label": label.strip(), "url": url.strip()})
        raw.append({
            "slug": b.get("slug"),
            "title": b.get("title"),
            "date": b.get("date"),
            "short": b.get("short"),
            "description": b.get("description"),
            "photos": photos,
            "videos": videos,
            "quotes": quotes,
            "links": links,
            "translations": b.get("translations"),
        })
    return _clean_highlights(raw)


def _highlights_to_bloks(highlights):
    bloks = []
    for h in (highlights or []):
        bloks.append({
            "_uid": uuid.uuid4().hex,
            "component": "highlight",
            "slug": h.get("slug") or "",
            "title": h.get("title") or "",
            "date": h.get("date") or "",
            "short": h.get("short") or "",
            "description": h.get("description") or "",
            "photos": "\n".join(
                (p.get("url") or "") + (" | " + p.get("caption") if p.get("caption") else "")
                for p in (h.get("photos") or []) if p.get("url")),
            "videos": "\n".join(
                (v.get("url") or "") + (" | " + v.get("caption") if v.get("caption") else "")
                for v in (h.get("videos") or []) if v.get("url")),
            "quotes": "\n".join(
                (q.get("text") or "") + (" | " + q.get("attribution") if q.get("attribution") else "")
                for q in (h.get("quotes") or []) if q.get("text")),
            "links": "\n".join(
                ((l.get("label") or l.get("url") or "") + " | " + (l.get("url") or ""))
                for l in (h.get("links") or []) if l.get("url")),
            "translations": json.dumps(h.get("translations") or {}, ensure_ascii=False) if h.get("translations") else "",
        })
    return bloks



# -------------------------------------------------------------------- rooms
def _rooms_num_list(value, n=3):
    if not isinstance(value, (list, tuple)) or len(value) != n:
        return None
    try:
        xs = [float(x) for x in value]
    except Exception:  # noqa: BLE001
        return None
    if any(x != x or x in (float("inf"), float("-inf")) for x in xs):
        return None
    return xs


def _rooms_r3(xs):
    return [round(float(x), 3) for x in xs]


def _clean_rooms(raw):
    """Validate and clamp the gallery-room configuration stored in the organisation."""
    if not isinstance(raw, dict):
        return None
    galleries_raw = raw.get("galleries")
    if not isinstance(galleries_raw, list):
        return None
    out = []
    seen = set()
    for g in galleries_raw[:8]:
        if not isinstance(g, dict):
            continue
        gid = str(g.get("id") or "").strip().lower()
        if not re.match(r"^[a-z0-9_-]{1,24}$", gid) or gid in seen:
            continue
        name = str(g.get("name") or gid).strip()[:48] or gid
        sc = g.get("scene") if isinstance(g.get("scene"), dict) else {}
        model_url = str(sc.get("modelUrl") or "").strip()
        content_url = str(sc.get("contentUrl") or "").strip()
        poster = str(sc.get("posterUrl") or "").strip()
        collision = str(sc.get("collisionUrl") or "").strip()
        if model_url.startswith("/") or model_url.startswith("https://"):
            # mesh gallery (three.js GLB scene, optional annex GLB)
            annex_url = str(sc.get("annexUrl") or "").strip()
            scene = {"modelUrl": model_url}
            if annex_url.startswith("/") or annex_url.startswith("https://"):
                scene["annexUrl"] = annex_url
            if poster.startswith("/") or poster.startswith("https://"):
                scene["posterUrl"] = poster
        elif content_url.startswith("https://"):
            try:
                budget = float(sc.get("budget") if isinstance(sc.get("budget"), (int, float)) else 2)
            except Exception:  # noqa: BLE001
                budget = 2.0
            budget = round(max(0.5, min(10.0, budget)), 2)
            scene = {"contentUrl": content_url, "posterUrl": poster, "budget": budget}
            if collision.startswith("https://"):
                scene["collisionUrl"] = collision
        else:
            continue
        attribution = None
        attr = g.get("attribution") if isinstance(g.get("attribution"), dict) else None
        if attr:
            attribution = {
                "title": str(attr.get("title") or "")[:80],
                "author": str(attr.get("author") or "")[:80],
                "license": str(attr.get("license") or "")[:40],
                "url": str(attr.get("url") or "")[:300],
            }
        initial = g.get("initial") if isinstance(g.get("initial"), dict) else {}
        ipos = _rooms_num_list(initial.get("position"))
        itar = _rooms_num_list(initial.get("target"))
        if not ipos or not itar:
            continue
        try:
            ifov = float(initial.get("fov") if isinstance(initial.get("fov"), (int, float)) else 90)
        except Exception:  # noqa: BLE001
            ifov = 90.0
        ifov = round(max(30.0, min(120.0, ifov)), 1)
        views = []
        for v in (g.get("views") or [])[:8]:
            if not isinstance(v, dict):
                continue
            vp = _rooms_num_list(v.get("position"))
            vt = _rooms_num_list(v.get("target"))
            if not vp or not vt:
                continue
            vpiv = _rooms_num_list(v.get("pivot")) or vt
            try:
                vfov = float(v.get("fov") if isinstance(v.get("fov"), (int, float)) else ifov)
            except Exception:  # noqa: BLE001
                vfov = ifov
            views.append({
                "name": str(v.get("name") or "View").strip()[:32] or "View",
                "pivot": _rooms_r3(vpiv),
                "position": _rooms_r3(vp),
                "target": _rooms_r3(vt),
                "fov": round(max(30.0, min(120.0, vfov)), 1),
            })
        walls = []
        used_wids = set()
        for w in (g.get("walls") or [])[:64]:
            if not isinstance(w, dict):
                continue
            wtype = str(w.get("type") or "").strip().lower()
            wid = re.sub(r"[^A-Za-z0-9_-]", "", str(w.get("id") or ""))[:24] or ("W%d" % (len(walls) + 1))
            while wid in used_wids:
                wid += "x"
            try:
                wy0 = float(w.get("y0") if isinstance(w.get("y0"), (int, float)) else 0.5)
                wy1 = float(w.get("y1") if isinstance(w.get("y1"), (int, float)) else 2.5)
                wpad = float(w.get("pad") if isinstance(w.get("pad"), (int, float)) else 0.4)
            except Exception:  # noqa: BLE001
                wy0, wy1, wpad = 0.5, 2.5, 0.4
            wy0 = round(max(0.0, min(4.5, wy0)), 2)
            wy1 = round(max(0.0, min(4.5, wy1)), 2)
            if wy1 - wy0 < 0.25:
                continue
            wpad = round(max(0.0, min(2.5, wpad)), 2)
            if wtype == "line":
                wa = _rooms_num_list(w.get("a"), 2)
                wb = _rooms_num_list(w.get("b"), 2)
                wn = _rooms_num_list(w.get("n"), 2)
                if not wa or not wb or not wn:
                    continue
                if math.hypot(wb[0] - wa[0], wb[1] - wa[1]) < 0.4:
                    continue
                nl = math.hypot(wn[0], wn[1])
                if nl < 1e-4:
                    continue
                walls.append({
                    "id": wid, "type": "line",
                    "a": [round(wa[0], 3), round(wa[1], 3)],
                    "b": [round(wb[0], 3), round(wb[1], 3)],
                    "n": [round(wn[0] / nl, 5), round(wn[1] / nl, 5)],
                    "y0": wy0, "y1": wy1, "pad": wpad,
                })
                used_wids.add(wid)
            elif wtype == "arc":
                wc = _rooms_num_list(w.get("c"), 2)
                if not wc:
                    continue
                try:
                    wr = float(w.get("r"))
                    wa0 = float(w.get("a0"))
                    wa1 = float(w.get("a1"))
                except Exception:  # noqa: BLE001
                    continue
                if not (1.0 <= wr <= 60.0):
                    continue
                if wa1 <= wa0:
                    wa1 += 360.0
                if wa1 - wa0 < 2.0 or wa1 - wa0 > 360.0:
                    continue
                walls.append({
                    "id": wid, "type": "arc",
                    "c": [round(wc[0], 3), round(wc[1], 3)],
                    "r": round(wr, 3), "a0": round(wa0, 2), "a1": round(wa1, 2),
                    "y0": wy0, "y1": wy1, "pad": wpad,
                })
                used_wids.add(wid)
        slots = []
        used_ids = set()
        for s in (g.get("slots") or [])[:800]:
            if not isinstance(s, dict):
                continue
            sp = _rooms_num_list(s.get("pos"))
            sn = _rooms_num_list(s.get("normal"))
            if not sp or not sn:
                continue
            nx, nz = float(sn[0]), float(sn[2])
            ln = math.sqrt(nx * nx + nz * nz)
            if ln < 1e-4:
                continue
            nx /= ln
            nz /= ln
            try:
                w = float(s.get("w") if isinstance(s.get("w"), (int, float)) else 1.2)
                h = float(s.get("h") if isinstance(s.get("h"), (int, float)) else 1.0)
            except Exception:  # noqa: BLE001
                w, h = 1.2, 1.0
            w = round(max(0.3, min(4.0, w)), 2)
            h = round(max(0.3, min(4.0, h)), 2)
            sid = re.sub(r"[^A-Za-z0-9_-]", "", str(s.get("id") or ""))[:12] or ("S%d" % (len(slots) + 1))
            while sid in used_ids:
                sid += "x"
            used_ids.add(sid)
            slots.append({
                "id": sid,
                "pos": _rooms_r3(sp),
                "normal": [round(nx, 5), 0, round(nz, 5)],
                "w": w,
                "h": h,
            })
        entry = {
            "id": gid,
            "name": name,
            "scene": scene,
            "initial": {"position": _rooms_r3(ipos), "target": _rooms_r3(itar), "fov": ifov},
            "views": views,
            "slots": slots,
        }
        if attribution:
            entry["attribution"] = attribution
        if walls:
            entry["walls"] = walls
        out.append(entry)
        seen.add(gid)
    if not out:
        return None
    default = str(raw.get("default") or "").strip().lower()
    if default not in seen:
        default = out[0]["id"]
    return {"version": 1, "default": default, "galleries": out}


def _parse_rooms_json(value):
    if isinstance(value, (dict, list)):
        raw = value
    elif isinstance(value, str) and value.strip():
        try:
            raw = json.loads(value)
        except Exception:  # noqa: BLE001
            return None
    else:
        return None
    return _clean_rooms(raw)


def _local_rooms():
    try:
        return _clean_rooms(_read_json(ROOMS_PATH, {}))
    except Exception:  # noqa: BLE001
        return None


def _rooms_seed():
    rooms = _local_rooms()
    return rooms or {"version": 1, "default": "", "galleries": []}


def _ensure_org_rooms_field():
    return _ensure_org_field("rooms_json", "Gallery rooms (JSON — managed by the site)")

def _storyblok_save_rooms(rooms):
    slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
    _ensure_org_rooms_field()
    story = _sb_mapi_find_story(slug)
    content = copy.deepcopy(story.get("content") or {})
    content["rooms_json"] = json.dumps(rooms, ensure_ascii=False)
    _sb_mapi_save_story(story, content, publish=True)
    updated = {"content": content, "published_at": now_iso(), "updated_at": now_iso()}
    with _LOCK:
        _CACHE["sb_org"] = (time.time(), _sb_map_org(updated))
    return True, get_organization()


def _clean_ticks(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:  # noqa: BLE001
            return None
    if not isinstance(raw, dict):
        return None
    out = {}
    for k, v in list(raw.items())[:200]:
        if isinstance(k, str) and re.match(r"^s\d{1,2}-\d{1,2}$", k) and v:
            out[k] = True
    return out


def get_handoff_ticks():
    """Admin-only checklist state (Storyblok org story field or local JSON)."""
    if content_source() == "storyblok":
        slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
        story = _storyblok_story(slug) or (_storyblok_story("organization") if slug == "organisation" else None)
        c = (story or {}).get("content") or {}
        ticks = _clean_ticks(c.get("handoff_ticks_json"))
        if ticks is not None:
            return ticks
        return {}
    return _clean_ticks(_read_json(HANDOFF_TICKS_PATH, {}) or {}) or {}


def _ensure_org_field(field, display_name):
    """Make sure the Storyblok organisation component has a textarea field."""
    status, data = _mapi_call("GET", "/components?per_page=100")
    if status != 200 or not isinstance(data, dict):
        return False
    for comp in data.get("components") or []:
        if not isinstance(comp, dict) or comp.get("name") != "organisation":
            continue
        schema = comp.get("schema") or {}
        if field in schema:
            return True
        schema[field] = {"type": "textarea", "pos": 99, "display_name": display_name}
        st, res = _mapi_call("PUT", "/components/%s" % comp.get("id"), {"component": {
            "display_name": comp.get("display_name") or "Organisation",
            "is_root": True, "is_nestable": False, "schema": schema,
        }})
        return st in (200, 201)
    return False


def _storyblok_save_ticks(ticks):
    slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
    _ensure_org_field("handoff_ticks_json", "Handoff checklist ticks (JSON — managed by the site)")
    story = _sb_mapi_find_story(slug)
    content = copy.deepcopy(story.get("content") or {})
    content["handoff_ticks_json"] = json.dumps(ticks, ensure_ascii=False)
    _sb_mapi_save_story(story, content, publish=True)
    with _LOCK:
        _CACHE.pop("sb_org", None)
    return True, {"ok": True, "ticks": ticks}


def _sb_map_org(story):
    """Map a Storyblok `organisation` story onto the organization.json shape."""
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
    return {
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
        "hidden_works": _sb_lines(c.get("hidden_works")),
        "highlights": _sb_highlights_from_bloks(c.get("highlights")),
        "rooms": _parse_rooms_json(c.get("rooms_json")),
    }


def _storyblok_organization():
    slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
    story = _storyblok_story(slug) or (_storyblok_story("organization") if slug == "organisation" else None)
    return _sb_map_org(story) if story else None


def get_organization():
    if content_source() == "storyblok":
        sb = _storyblok_cached("sb_org", _storyblok_organization)
        if sb is not None:
            org = dict(sb)
            org.setdefault("collection_order", [])
            org.setdefault("collection_renames", {})
            org.setdefault("hidden_collections", [])
            org.setdefault("hidden_works", [])
            org.setdefault("highlights", [])
            org.setdefault("default_filter", {"platform": "all", "collection": "all", "sale": False, "sort": "newest"})
            if not org.get("rooms"):
                org["rooms"] = _rooms_seed()
            return org
    org = _read_json(ORG_PATH, {}) or {}
    org.setdefault("collection_order", [])
    org.setdefault("collection_renames", {})
    org.setdefault("hidden_collections", [])
    org.setdefault("hidden_works", [])
    org.setdefault("highlights", [])
    org.setdefault("default_filter", {"platform": "all", "collection": "all", "sale": False, "sort": "newest"})
    org["rooms"] = _rooms_seed()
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
    hidden_works = set(org.get("hidden_works") or [])
    renames = org.get("collection_renames") or {}
    order = org.get("collection_order") or []

    items = []
    for it in base.get("items", []):
        slug = it.get("collection_slug")
        if slug in hidden or it.get("uid") in hidden_works or _is_burned_work(it):
            continue
        if slug in renames and renames[slug]:
            it = dict(it)
            it["collection"] = renames[slug]
        items.append(it)

    counts_by_slug = {}
    for it in items:
        cs = it.get("collection_slug")
        counts_by_slug[cs] = counts_by_slug.get(cs, 0) + 1

    meta = dict(base.get("meta") or {})
    cols = []
    for c in meta.get("collections", []):
        slug = c.get("slug")
        if slug in hidden:
            continue
        c = dict(c)
        if slug in renames and renames[slug]:
            c["name"] = renames[slug]
        c["count"] = counts_by_slug.get(slug, 0)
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
    platforms = {}
    for p_name, p_meta in (meta.get("platforms") or {}).items():
        pm = dict(p_meta) if isinstance(p_meta, dict) else {}
        pm["count"] = 0
        pm["for_sale"] = 0
        platforms[p_name] = pm
    for it in items:
        p_name = it.get("platform") or "objkt"
        pm = platforms.setdefault(p_name, {"count": 0, "for_sale": 0})
        pm["count"] = pm.get("count", 0) + 1
        pm["for_sale"] = pm.get("for_sale", 0) + (1 if it.get("listing") else 0)
    meta["platforms"] = platforms
    meta["organization"] = {
        "collection_order": order,
        "collection_renames": renames,
        "hidden_collections": sorted(hidden),
        "hidden_works": sorted(hidden_works),
        "highlights": org.get("highlights") or [],
        "default_filter": org.get("default_filter") or {},
    }
    return {"meta": meta, "items": items}


def find_item(uid):
    try:
        hidden = set((get_organization() or {}).get("hidden_works") or [])
    except Exception:
        hidden = set()
    if uid in hidden:
        return None
    for it in _cached_json(CATALOG_PATH, "catalog_base", _load_catalog_base).get("items", []):
        if it.get("uid") == uid:
            return None if _is_burned_work(it) else it
    return None


def get_hidden_items(cookie_header=None):
    """Admin-only: works hidden from the site — burned/0-owner works (auto) and
    manually hidden works — with enough metadata to track them."""
    if content_source() == "storyblok" and _management_token():
        if not _is_admin_cookie(cookie_header):
            return {"ok": False, "auth_required": True, "items": [], "counts": {},
                    "error": "Sign in with your admin wallet to view hidden items."}
    org = get_organization() or {}
    hidden = set(org.get("hidden_works") or [])
    hidden_cols = set(org.get("hidden_collections") or [])
    renames = org.get("collection_renames") or {}
    base = _cached_json(CATALOG_PATH, "catalog_base", _load_catalog_base)
    manual_only = []
    burned_list = []
    for it in base.get("items", []):
        uid = it.get("uid")
        manual = uid in hidden
        burned = _is_burned_work(it)
        if not manual and not burned:
            continue
        slug = it.get("collection_slug")
        img = it.get("image") if isinstance(it.get("image"), dict) else {}
        rec = {
            "uid": uid,
            "name": it.get("name") or "",
            "collection": renames.get(slug) or it.get("collection") or "",
            "collection_slug": slug,
            "platform": it.get("platform") or "objkt",
            "url": it.get("url") or "",
            "token_id": it.get("token_id"),
            "supply": it.get("supply"),
            "owners": it.get("owners", 0),
            "created_at": it.get("created_at") or "",
            "thumb": img.get("thumb") or img.get("detail") or "",
            "burned": burned,
            "manual": manual,
            "reason": "burned" if burned else "manual",
        }
        if manual and not burned:
            manual_only.append(rec)
        else:
            burned_list.append(rec)
    manual_only.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    burned_list.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    items = manual_only + burned_list
    counts = {
        "total": len(items),
        "burned": sum(1 for r in items if r["burned"]),
        "manual": sum(1 for r in items if r["manual"] and not r["burned"]),
        "manual_overlap": sum(1 for r in items if r["manual"] and r["burned"]),
        "hidden_collections": len(hidden_cols),
    }
    return {"ok": True, "items": items, "counts": counts,
            "generated_at": (base.get("meta") or {}).get("generated_at")}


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


def _sb_map_about(story):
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


def _storyblok_about():
    story = _storyblok_story(os.environ.get("STORYBLOK_ABOUT_SLUG", "about"))
    return _sb_map_about(story) if story else None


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


# ----------------------------------------------------- wallet-signed admin auth
_B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_EDPK_PREFIX = bytes([13, 15, 37, 217])
_ED25519_SIG_PREFIX = bytes([9, 245, 205, 134, 18])
_GENERIC_SIG_PREFIX = bytes([4, 130, 43])
_TZ1_PREFIX = bytes([6, 161, 159])
_ADMIN_COOKIE = "janis_admin"
_SESSION_TTL = 12 * 3600
_CHALLENGE_TTL = 300

# Ed25519 curve constants (RFC 8032)
_ED_P = 2 ** 255 - 19
_ED_L = 2 ** 252 + 27742317777372353535851937790883648493
_ED_D = -121665 * pow(121666, _ED_P - 2, _ED_P) % _ED_P
_ED_I = pow(2, (_ED_P - 1) // 4, _ED_P)


def _b58decode(text):
    n = 0
    for ch in text:
        n = n * 58 + _B58_ALPHABET.index(ch)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(text) - len(text.lstrip("1"))
    return b"\x00" * pad + raw


def _b58encode(data):
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = _B58_ALPHABET[r] + out
    pad = len(data) - len(data.lstrip(b"\x00"))
    return "1" * pad + out


def _b58check_decode(text):
    raw = _b58decode(text or "")
    if len(raw) < 5:
        raise ValueError("Invalid base58check value")
    check = hashlib.sha256(hashlib.sha256(raw[:-4]).digest()).digest()[:4]
    if check != raw[-4:]:
        raise ValueError("Invalid base58check checksum")
    return raw[:-4]


def _blake2b(data, size=32):
    return hashlib.blake2b(data, digest_size=size).digest()


def _ed25519_xrecover(y):
    xx = (y * y - 1) * pow(_ED_D * y * y + 1, _ED_P - 2, _ED_P) % _ED_P
    x = pow(xx, (_ED_P + 3) // 8, _ED_P)
    if (x * x - xx) % _ED_P != 0:
        x = (x * _ED_I) % _ED_P
    if x % 2 != 0:
        x = _ED_P - x
    return x


_ED_BY = 4 * pow(5, _ED_P - 2, _ED_P) % _ED_P
_ED_B = (_ed25519_xrecover(_ED_BY), _ED_BY)


def _ed_add(p1, p2):
    x1, y1 = p1
    x2, y2 = p2
    x3 = (x1 * y2 + x2 * y1) * pow(1 + _ED_D * x1 * x2 * y1 * y2, _ED_P - 2, _ED_P)
    y3 = (y1 * y2 + x1 * x2) * pow(1 - _ED_D * x1 * x2 * y1 * y2, _ED_P - 2, _ED_P)
    return (x3 % _ED_P, y3 % _ED_P)


def _ed_scalarmult(point, e):
    out = (0, 1)
    addend = point
    while e:
        if e & 1:
            out = _ed_add(out, addend)
        addend = _ed_add(addend, addend)
        e >>= 1
    return out


def _ed_decodepoint(data):
    y = int.from_bytes(data, "little") & ((1 << 255) - 1)
    x = _ed25519_xrecover(y)
    if (x & 1) != (data[31] >> 7):
        x = _ED_P - x
    point = (x, y)
    if (-x * x + y * y - 1 - _ED_D * x * x * y * y) % _ED_P != 0:
        raise ValueError("Point is not on the ed25519 curve")
    return point


def _ed25519_verify(pk, msg, sig):
    if len(pk) != 32 or len(sig) != 64:
        return False
    try:
        a_pt = _ed_decodepoint(pk)
        r_pt = _ed_decodepoint(sig[:32])
    except ValueError:
        return False
    s_int = int.from_bytes(sig[32:], "little")
    if s_int >= _ED_L:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + pk + msg).digest(), "little")
    return _ed_scalarmult(_ED_B, s_int) == _ed_add(r_pt, _ed_scalarmult(a_pt, h))


def _is_tz_address(address):
    if not isinstance(address, str) or not re.match(r"^tz[123][1-9A-HJ-NP-Za-km-z]{33}$", address):
        return False
    try:
        return len(_b58check_decode(address)) == 23
    except ValueError:
        return False


def _tz1_from_edpk(pk_raw):
    payload = _TZ1_PREFIX + _blake2b(pk_raw, 20)
    check = hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    return _b58encode(payload + check)


def _tezos_manager_key(address):
    rpc = os.environ.get("TEZOS_RPC") or "https://rpc.tzkt.io/mainnet"
    status, data = curl_json("GET", "%s/chains/main/blocks/head/context/contracts/%s/manager_key" % (rpc.rstrip("/"), address), timeout=15)
    if status == 200 and isinstance(data, str) and data.startswith(("edpk", "sppk", "p2pk")):
        return data
    return None


def _admin_secret():
    return os.environ.get("ADMIN_SECRET") or ""


def _management_token():
    return os.environ.get("STORYBLOK_PERSONAL_TOKEN") or os.environ.get("STORYBLOK_MANAGEMENT_TOKEN") or ""


def admin_editing_available():
    return content_source() == "storyblok" and bool(_management_token()) and bool(_admin_secret())


def _b64url_encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign_token(payload):
    secret = _admin_secret()
    if not secret:
        raise RuntimeError("ADMIN_SECRET is not configured")
    body = _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    sig = hmac.new(secret.encode("utf-8"), ("v1." + body).encode("ascii"), hashlib.sha256).digest()
    return "v1." + body + "." + _b64url_encode(sig)


def _verify_token(token, purpose):
    secret = _admin_secret()
    if not secret or not isinstance(token, str) or token.count(".") != 2:
        return None
    prefix, body, sig_text = token.split(".", 2)
    if prefix != "v1":
        return None
    expected = hmac.new(secret.encode("utf-8"), ("v1." + body).encode("ascii"), hashlib.sha256).digest()
    try:
        given = _b64url_decode(sig_text)
        if not hmac.compare_digest(expected, given):
            return None
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict) or payload.get("purpose") != purpose:
        return None
    try:
        if int(payload.get("exp") or 0) < int(time.time()):
            return None
    except Exception:
        return None
    return payload


def _parse_cookies(cookie_header):
    out = {}
    for part in (cookie_header or "").split(";"):
        if "=" in part:
            k, _, v = part.partition("=")
            out[k.strip()] = v.strip()
    return out


def get_admin_session(cookie_header):
    """Return the verified admin session payload from the request Cookie header."""
    token = _parse_cookies(cookie_header).get(_ADMIN_COOKIE)
    return _verify_token(token, "session") if token else None


def admin_cookie_header(token, secure=True):
    attrs = ["%s=%s" % (_ADMIN_COOKIE, token), "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=%d" % _SESSION_TTL]
    if secure:
        attrs.append("Secure")
    return "; ".join(attrs)


def admin_clear_cookie_header(secure=True):
    attrs = ["%s=" % _ADMIN_COOKIE, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"]
    if secure:
        attrs.append("Secure")
    return "; ".join(attrs)


def _admin_challenge_message(address, nonce, issued_at):
    return ("Tezos Signed Message: janisour.com admin login\n"
            "Address: %s\nNonce: %s\nIssued At: %s" % (address, nonce, issued_at))


def admin_login_challenge(address):
    if not admin_editing_available():
        return False, "Inline editing is not enabled on this deployment (needs STORYBLOK_PERSONAL_TOKEN and ADMIN_SECRET)."
    address = str(address or "").strip()
    if not _is_tz_address(address):
        return False, "Connect a Tezos (tz1) admin wallet to sign in."
    if address not in get_admin_config().get("tezos", []):
        return False, "This wallet is not on the admin allowlist."
    nonce = secrets.token_hex(16)
    issued_at = now_iso()
    message = _admin_challenge_message(address, nonce, issued_at)
    msg_bytes = message.encode("utf-8")
    payload = "0501" + ("%08x" % len(msg_bytes)) + msg_bytes.hex()
    exp = int(time.time()) + _CHALLENGE_TTL
    token = _sign_token({"purpose": "challenge", "sub": address, "nonce": nonce, "iat": issued_at, "exp": exp})
    return True, {
        "ok": True,
        "address": address,
        "message": message,
        "payload": payload,
        "challenge": token,
        "expires_in": _CHALLENGE_TTL,
    }


def admin_login_verify(body):
    if not admin_editing_available():
        return False, "Inline editing is not enabled on this deployment."
    body = body if isinstance(body, dict) else {}
    address = str(body.get("address") or "").strip()
    challenge = str(body.get("challenge") or "")
    signature = str(body.get("signature") or "").strip()
    claim = _verify_token(challenge, "challenge")
    if not claim or claim.get("sub") != address or not _is_tz_address(address):
        return False, "Login challenge is invalid or expired — try signing in again."
    if address not in get_admin_config().get("tezos", []):
        return False, "This wallet is not on the admin allowlist."
    if not address.startswith("tz1"):
        return False, "Only tz1 (ed25519) admin wallets are supported for signing in right now."
    # Public key: prefer the on-chain manager key; fall back to a client-supplied one if it matches the address.
    pk_text = _tezos_manager_key(address)
    try:
        if pk_text:
            pk_full = _b58check_decode(pk_text)
            if pk_full[:4] != _EDPK_PREFIX:
                return False, "On-chain public key type is not supported for sign-in."
            pk_raw = pk_full[4:]
        else:
            pk_text = str(body.get("publicKey") or "").strip()
            pk_full = _b58check_decode(pk_text)
            if pk_full[:4] != _EDPK_PREFIX:
                return False, "Public key type is not supported for sign-in."
            pk_raw = pk_full[4:]
        if _tz1_from_edpk(pk_raw) != address:
            return False, "Public key does not match the admin address."
        sig_full = _b58check_decode(signature)
        if sig_full[:5] == _ED25519_SIG_PREFIX:
            sig_raw = sig_full[5:]
        elif sig_full[:3] == _GENERIC_SIG_PREFIX:
            sig_raw = sig_full[3:]
        else:
            return False, "Unsupported signature format — reconnect with Temple or another Beacon wallet."
        if len(sig_raw) != 64:
            return False, "Invalid signature length."
        message = _admin_challenge_message(address, claim.get("nonce") or "", claim.get("iat") or "")
        msg_bytes = message.encode("utf-8")
        payload = "0501" + ("%08x" % len(msg_bytes)) + msg_bytes.hex()
        digest = _blake2b(bytes.fromhex(payload), 32)
        if not _ed25519_verify(pk_raw, digest, sig_raw):
            return False, "Signature verification failed."
    except ValueError as exc:
        return False, "Could not verify signature: %s" % exc
    exp = int(time.time()) + _SESSION_TTL
    token = _sign_token({"purpose": "session", "sub": address, "iat": now_iso(), "exp": exp})
    return True, {
        "ok": True,
        "address": address,
        "expires_at": datetime.fromtimestamp(exp, timezone.utc).isoformat(timespec="seconds"),
        "session": token,
    }


def is_auth_error(res):
    if not isinstance(res, str):
        return False
    return res.startswith("Sign in with") or "admin allowlist" in res


# ------------------------------------------------------- social share metadata
def site_base_url():
    return (os.environ.get("SITE_URL") or "https://www.janisour.com").rstrip("/")


def _og_trim(text, limit=200):
    text = " ".join(str(text or "").split())
    if len(text) <= limit:
        return text
    cut = text[:limit - 1]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,.;:-") + "…"


def share_meta(work_uid=None):
    """Open Graph / Twitter metadata for the home page or one work (?work=uid)."""
    base = site_base_url()
    meta = {
        "site_name": "Janis — photographs",
        "type": "website",
        "twitter_card": "summary_large_image",
    }
    item = find_item(work_uid) if work_uid else None
    if item:
        name = item.get("name") or "Untitled"
        collection = item.get("collection") or "Works"
        try:
            org = get_organization() or {}
            renamed = (org.get("collection_renames") or {}).get(item.get("collection_slug"))
            if renamed:
                collection = renamed
        except Exception:  # noqa: BLE001
            pass
        platform = "objkt.com" if item.get("platform") == "objkt" else "transient.xyz"
        desc = " ".join(str(item.get("description") or "").split())
        if not desc:
            bits = [collection, platform]
            try:
                if int(item.get("supply") or 0) > 1:
                    bits.append("edition of %s" % item.get("supply"))
            except Exception:  # noqa: BLE001
                pass
            desc = "%s — %s · Janis (janisour33)" % (name, " · ".join(bits))
        uid = item.get("uid")
        uid_q = quote(str(uid), safe="-._~")
        og_img = "%s/data/og/%s.jpg" % (base, uid_q)
        meta.update({
            "title": "%s — Janis" % name,
            "document_title": "%s — Janis (janisour33)" % name,
            "description": _og_trim(desc, 200),
            "url": "%s/?work=%s" % (base, uid_q),
            "image": og_img,
            "image_width": 1200,
            "image_height": 630,
            "image_alt": "%s — %s" % (name, collection),
            "type": "article",
            "jsonld": {
                "@context": "https://schema.org",
                "@type": "VisualArtwork",
                "name": name,
                "url": "%s/?work=%s" % (base, uid_q),
                "image": og_img,
                "description": _og_trim(desc, 300),
                "artMedium": "digital photograph / NFT",
                "artform": "photography",
                "creator": {"@type": "Person", "name": "Janis", "alternateName": "janisour33", "url": base + "/"},
                **({"dateCreated": str(item.get("created_at"))[:10]} if item.get("created_at") else {}),
            },
        })
    else:
        tagline = "I turn what I cannot say into photographs."
        try:
            about = get_about() or {}
            tagline = (about.get("tagline") or tagline).strip()
        except Exception:  # noqa: BLE001
            pass
        try:
            total = len(get_catalog().get("items") or [])
        except Exception:  # noqa: BLE001
            total = 0
        desc = "%s The complete photographic collection of Janis (janisour33) across objkt.com and transient.xyz — %d works in one wall." % (tagline, total)
        meta.update({
            "title": "Janis — photographs",
            "document_title": "Janis — photographs",
            "description": _og_trim(desc, 250),
            "url": base + "/",
            "image": base + "/og.jpg",
            "image_width": 1200,
            "image_height": 630,
            "image_alt": "Janis — photographs, janisour33",
            "jsonld": {
                "@context": "https://schema.org",
                "@type": "WebSite",
                "name": "Janis — photographs",
                "url": base + "/",
                "description": _og_trim(desc, 250),
                "author": {"@type": "Person", "name": "Janis", "alternateName": "janisour33"},
            },
        })
    return meta


def _attr(value):
    return html.escape(str(value if value is not None else ""), quote=True)


def share_meta_html(meta):
    t = _attr(meta["document_title"])
    title = _attr(meta["title"])
    desc = _attr(meta["description"])
    url = _attr(meta["url"])
    image = _attr(meta["image"])
    alt = _attr(meta["image_alt"])
    lines = [
        "<title>%s</title>" % t,
        '<meta name="description" content="%s">' % desc,
        '<link rel="canonical" href="%s">' % url,
        '<meta property="og:site_name" content="%s">' % _attr(meta["site_name"]),
        '<meta property="og:type" content="%s">' % _attr(meta["type"]),
        '<meta property="og:title" content="%s">' % title,
        '<meta property="og:description" content="%s">' % desc,
        '<meta property="og:url" content="%s">' % url,
        '<meta property="og:image" content="%s">' % image,
        '<meta property="og:image:type" content="image/jpeg">',
        '<meta property="og:image:width" content="%d">' % int(meta["image_width"]),
        '<meta property="og:image:height" content="%d">' % int(meta["image_height"]),
        '<meta property="og:image:alt" content="%s">' % alt,
        '<meta name="twitter:card" content="%s">' % _attr(meta["twitter_card"]),
        '<meta name="twitter:title" content="%s">' % title,
        '<meta name="twitter:description" content="%s">' % desc,
        '<meta name="twitter:image" content="%s">' % image,
        '<meta name="twitter:image:alt" content="%s">' % alt,
    ]
    if meta.get("jsonld"):
        lines.append('<script type="application/ld+json">%s</script>' % json.dumps(meta["jsonld"], ensure_ascii=False))
    return "\n    ".join(lines)


def render_index_html(work_uid=None, country=None):
    """Page template with server-injected share metadata for the home page or one work."""
    doc = None
    for candidate in (os.path.join(BASE, "page.html"), os.path.join(HERE, "page.html")):
        if os.path.isfile(candidate):
            with open(candidate, "r", encoding="utf-8") as fh:
                doc = fh.read()
            break
    if doc is None:
        raise FileNotFoundError("page.html template not found")
    block = share_meta_html(share_meta(work_uid))
    start_marker = "<!-- share:start -->"
    end_marker = "<!-- share:end -->"
    if start_marker in doc and end_marker in doc:
        a = doc.index(start_marker) + len(start_marker)
        b = doc.index(end_marker)
        doc = doc[:a] + "\n    " + block + "\n    " + doc[b:]
    # Sensible default language from the visitor's region (Vercel edge country).
    cc = str(country or "").strip().upper()
    lang_hint = ""
    if cc in ("IR", "AF", "TJ"):
        lang_hint = "fa"
    elif cc in ("KR", "KP"):
        lang_hint = "ko"
    return doc.replace('<meta name="janis-default-lang" content="">',
                       '<meta name="janis-default-lang" content="%s">' % lang_hint)


# ----------------------------------------------- Storyblok Management API writes
def _mapi_call(method, path, payload=None):
    token = _management_token()
    if not token:
        return 0, {"error": "STORYBLOK_PERSONAL_TOKEN is not configured."}
    space = os.environ.get("STORYBLOK_SPACE_ID") or "297555447568250"
    url = "https://mapi.storyblok.com/v1/spaces/%s%s" % (space, path)
    return curl_json(method, url, payload=payload, headers={"Authorization": token}, timeout=30)


def _mapi_error(data, status):
    if isinstance(data, dict):
        msg = data.get("error") or data.get("message") or data.get("raw")
        if msg:
            return "Storyblok API error (%s): %s" % (status, str(msg)[:200])
    return "Storyblok API error (%s)" % status


def _sb_mapi_find_story(slug):
    status, data = _mapi_call("GET", "/stories?per_page=100")
    if status != 200 or not isinstance(data, dict):
        raise RuntimeError(_mapi_error(data, status))
    target = None
    for story in data.get("stories") or []:
        if isinstance(story, dict) and story.get("slug") == slug:
            target = story
            break
    if not target:
        raise RuntimeError("Story '%s' was not found in Storyblok." % slug)
    status, full = _mapi_call("GET", "/stories/%s" % target["id"])
    if status != 200 or not isinstance(full, dict) or not isinstance(full.get("story"), dict):
        raise RuntimeError(_mapi_error(full, status))
    return full["story"]


def _sb_mapi_save_story(story, content, publish=True):
    story_id = story.get("id")
    if not story_id:
        raise RuntimeError("Story has no id.")
    name = story.get("name") or story.get("slug") or "Story"
    slug = story.get("slug") or ""
    status, data = _mapi_call("PUT", "/stories/%s" % story_id,
                              {"story": {"name": name, "slug": slug, "content": content}})
    if status not in (200, 201):
        raise RuntimeError(_mapi_error(data, status))
    if publish:
        p_status, p_data = _mapi_call("GET", "/stories/%s/publish" % story_id)
        if p_status not in (200, 201):
            raise RuntimeError(_mapi_error(p_data, p_status))


def _sb_mapi_create_story(name, slug, content):
    status, data = _mapi_call("POST", "/stories", {"story": {"name": name, "slug": slug, "content": content}})
    if status not in (200, 201) or not isinstance(data, dict) or not isinstance(data.get("story"), dict):
        raise RuntimeError(_mapi_error(data, status))
    return data["story"]


PRINT_ORDERS_SLUG = "print-orders"


def _sb_print_orders_story():
    """The draft Storyblok story holding print orders (contains customer PII → never published)."""
    try:
        return _sb_mapi_find_story(PRINT_ORDERS_SLUG)
    except RuntimeError as exc:
        if "was not found" not in str(exc):
            raise
    story = _sb_mapi_create_story("Print orders", PRINT_ORDERS_SLUG,
                                  {"component": "print_orders", "orders_json": "[]"})
    if not story.get("id"):
        raise RuntimeError("Could not create the print-orders story in Storyblok.")
    return story


def _storyblok_read_print_orders(story):
    content = (story or {}).get("content") or {}
    raw = content.get("orders_json") or "[]"
    try:
        orders = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        orders = []
    return orders if isinstance(orders, list) else []


def _storyblok_list_print_orders():
    try:
        story = _sb_mapi_find_story(PRINT_ORDERS_SLUG)
    except RuntimeError as exc:
        if "was not found" in str(exc):
            return []
        raise
    return _storyblok_read_print_orders(story)


def _storyblok_append_print_order(order):
    story = _sb_print_orders_story()
    content = copy.deepcopy(story.get("content") or {})
    orders = _storyblok_read_print_orders(story)
    orders.append(order)
    orders = orders[-PRINT_ORDERS_MAX:]
    content["component"] = "print_orders"
    content["orders_json"] = json.dumps(orders, ensure_ascii=False)
    # publish=False: keep the customer's name/email/address out of the public CDN
    _sb_mapi_save_story(story, content, publish=False)


def _storyblok_save_about(payload):
    slug = os.environ.get("STORYBLOK_ABOUT_SLUG", "about")
    story = _sb_mapi_find_story(slug)
    content = copy.deepcopy(story.get("content") or {})
    for key in ("title", "name", "handle", "tagline", "contact", "footer"):
        if key in payload and isinstance(payload[key], str):
            content[key] = payload[key].strip()[:4000]
    if "paragraphs" in payload:
        paras = payload["paragraphs"]
        if isinstance(paras, str):
            paras = [p.strip() for p in re.split(r"\n\s*\n", paras) if p.strip()]
        if isinstance(paras, list):
            content["paragraphs"] = "\n\n".join(str(p).strip()[:4000] for p in paras if str(p).strip())
    if "links" in payload and isinstance(payload["links"], list):
        old_links = content.get("links") if isinstance(content.get("links"), list) else []
        bloks = []
        for i, link in enumerate(payload["links"]):
            if not isinstance(link, dict):
                continue
            url = str(link.get("url", "")).strip()
            if not url.startswith("http"):
                continue
            old = old_links[i] if i < len(old_links) and isinstance(old_links[i], dict) else {}
            bloks.append({
                "_uid": old.get("_uid") or uuid.uuid4().hex,
                "component": "social_link",
                "label": (str(link.get("label", "")).strip()[:120] or url),
                "url": url[:500],
            })
        content["links"] = bloks
    _sb_mapi_save_story(story, content, publish=True)
    updated = {"content": content, "published_at": now_iso(), "updated_at": now_iso()}
    with _LOCK:
        _CACHE["sb_about"] = (time.time(), _sb_map_about(updated))
    return True, get_about()


def _clean_admin_addresses(value, kind):
    if isinstance(value, str):
        items = _sb_lines(value)
    elif isinstance(value, list):
        items = [str(v).strip() for v in value if str(v).strip()]
    else:
        return None
    out = []
    for addr in items:
        if kind == "tezos":
            if not _is_tz_address(addr):
                raise ValueError("Not a valid Tezos address: %s" % addr[:60])
            out.append(addr)
        else:
            low = addr.lower()
            if not re.match(r"^0x[0-9a-f]{40}$", low):
                raise ValueError("Not a valid Ethereum address: %s" % addr[:60])
            out.append(low)
    return list(dict.fromkeys(out))


def _storyblok_save_organization(payload):
    slug = os.environ.get("STORYBLOK_ORG_SLUG", "organisation")
    story = _sb_mapi_find_story(slug)
    content = copy.deepcopy(story.get("content") or {})
    base = get_catalog()
    all_slugs = {c["slug"] for c in (_read_json(CATALOG_PATH, {}).get("meta", {}).get("collections") or [])}
    org = _sb_map_org(story)
    if "collection_order" in payload and isinstance(payload["collection_order"], list):
        order = [s for s in payload["collection_order"] if isinstance(s, str) and s in all_slugs]
        for s in (c["slug"] for c in base["meta"]["collections"]):
            if s not in order and s not in (payload.get("hidden_collections") or []):
                order.append(s)
        org["collection_order"] = order
    if "hidden_collections" in payload and isinstance(payload["hidden_collections"], list):
        org["hidden_collections"] = [s for s in payload["hidden_collections"] if isinstance(s, str) and s in all_slugs]
    if "hidden_works" in payload and isinstance(payload["hidden_works"], list):
        all_uids = {it.get("uid") for it in (_read_json(CATALOG_PATH, {}).get("items") or []) if it.get("uid")}
        org["hidden_works"] = list(dict.fromkeys(w for w in payload["hidden_works"] if isinstance(w, str) and w in all_uids))
    if "highlights" in payload:
        org["highlights"] = _clean_highlights(payload.get("highlights"))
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
    content["collection_order"] = "\n".join(org.get("collection_order") or [])
    content["collection_renames"] = "\n".join("%s | %s" % (k, v) for k, v in (org.get("collection_renames") or {}).items())
    content["hidden_collections"] = "\n".join(org.get("hidden_collections") or [])
    content["hidden_works"] = "\n".join(org.get("hidden_works") or [])
    content["highlights"] = _highlights_to_bloks(org.get("highlights") or [])
    df = org.get("default_filter") or {}
    content["default_platform"] = df.get("platform") or "all"
    content["default_collection"] = df.get("collection") or "all"
    content["default_sort"] = df.get("sort") or "newest"
    content["default_sale"] = bool(df.get("sale"))
    try:
        new_tez = _clean_admin_addresses(payload["admin_tezos"], "tezos") if "admin_tezos" in payload else org.get("admin_tezos") or []
        new_evm = _clean_admin_addresses(payload["admin_ethereum"], "ethereum") if "admin_ethereum" in payload else org.get("admin_ethereum") or []
    except ValueError as exc:
        return False, str(exc)
    if not new_tez and not new_evm:
        return False, "Keep at least one admin wallet."
    content["admin_tezos"] = "\n".join(new_tez)
    content["admin_ethereum"] = "\n".join(new_evm)
    _sb_mapi_save_story(story, content, publish=True)
    updated = {"content": content, "published_at": now_iso(), "updated_at": now_iso()}
    with _LOCK:
        _CACHE["sb_org"] = (time.time(), _sb_map_org(updated))
    return True, get_organization()


# -------------------------------------------------------------------- admin
def _env_list(name):
    return [x.strip() for x in (os.environ.get(name) or "").split(",") if x.strip()]


def get_admin_config(cookie_header=None):
    """Editor wallet allowlist + content source + admin session info for /admin.

    Allowlist sources, merged in order: Storyblok organisation story fields
    `admin_tezos` / `admin_ethereum` (so admins can add other admins by editing
    the story or the inline Organisation form), then data/admins.json, then
    ADMIN_TEZ / ADMIN_EVM env vars.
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
    editing = admin_editing_available()
    session = get_admin_session(cookie_header) if source == "storyblok" else None
    authed = bool(session) if source == "storyblok" else True
    writable = source == "local" or (editing and bool(session))
    return {
        "tezos": list(dict.fromkeys(tez)),
        "ethereum": list(dict.fromkeys(evm)),
        "backend": source,
        "writable": writable,
        "editing": editing,
        "auth_required": bool(source == "storyblok" and editing),
        "authed": authed,
        "admin_address": (session or {}).get("sub") if source == "storyblok" else None,
        "session_expires_at": (datetime.fromtimestamp(int(session["exp"]), timezone.utc).isoformat(timespec="seconds")
                               if session else None),
        "storyblok": source == "storyblok",
        "storyblok_space": space if source == "storyblok" else "",
        "storyblok_editor": ("https://app.storyblok.com/#/me/spaces/%s/stories" % space) if source == "storyblok" else "",
        "print_provider": os.environ.get("PRINT_PROVIDER") or "studio",
    }


def save_about(payload, session=None):
    if not isinstance(payload, dict):
        return False, "Expected a JSON object."
    source = content_source()
    if source == "storyblok":
        if not admin_editing_available():
            return False, "Inline editing is not enabled on this deployment — edit the About story in Storyblok."
        if not session or session.get("purpose") != "session":
            return False, "Sign in with your admin wallet to edit content."
        if session.get("sub") not in get_admin_config().get("tezos", []):
            return False, "This wallet is no longer on the admin allowlist."
        try:
            return _storyblok_save_about(payload)
        except Exception as exc:  # noqa: BLE001
            return False, str(exc)[:300]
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


def _storyblok_upload_asset(filename, content_type, raw_bytes):
    """Upload bytes to the Storyblok asset library (sign -> S3 multipart POST)."""
    status, data = _mapi_call("POST", "/assets", {"filename": filename})
    if status not in (200, 201) or not isinstance(data, dict) or not data.get("fields") or not data.get("post_url"):
        raise RuntimeError(_mapi_error(data, status))
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=os.path.splitext(filename)[1] or ".jpg") as tf:
            tf.write(raw_bytes)
            tmp_path = tf.name
        cmd = ["curl", "-sSL", "-m", "60", "-X", "POST", "-o", "/dev/null", "-w", "%{http_code}"]
        for k, v in (data.get("fields") or {}).items():
            cmd += ["--form-string", "%s=%s" % (k, v)]
        cmd += ["-F", "file=@%s;type=%s" % (tmp_path, content_type), data["post_url"]]
        proc = subprocess.run(cmd, capture_output=True, timeout=90)
        code = int(proc.stdout.decode().strip() or "0") if proc.returncode == 0 else 0
        if code not in (200, 201, 204):
            raise RuntimeError("Storyblok asset storage rejected the upload (%s)." % code)
    finally:
        if tmp_path:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    pretty = str(data.get("pretty_url") or "")
    if pretty.startswith("//"):
        return "https:" + pretty
    if pretty.startswith("http"):
        return pretty
    return "https://a.storyblok.com/" + pretty.lstrip("/")


def _handle_asset_upload(payload, use_storyblok):
    """Admin action: upload a base64 data-URL image or MP4 for a highlight."""
    m = re.match(r"^data:((?:image/(?:jpeg|jpg|png|webp))|video/mp4);base64,(.+)$", str(payload.get("data_url") or ""), re.S)
    if not m:
        return False, "Unsupported file. Use a JPG, PNG, WebP photo or an MP4 video."
    mime = m.group(1).replace("image/jpg", "image/jpeg")
    try:
        raw = base64.b64decode(m.group(2), validate=False)
    except Exception:
        return False, "Could not decode the uploaded file."
    if len(raw) > 3 * 1024 * 1024:
        return False, "File is too large — images should be under 3 MB after compression and videos under 3 MB (paste a hosted URL for larger videos)."
    if not raw:
        return False, "Empty file."
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4"}[mime]
    base = _hl_slug(re.sub(r"\.[A-Za-z0-9]+$", "", str(payload.get("filename") or "highlight")), "highlight")
    name = "%s-%s.%s" % (base[:50], uuid.uuid4().hex[:8], ext)
    if use_storyblok and _management_token():
        try:
            url = _storyblok_upload_asset(name, mime, raw)
            return True, {"ok": True, "url": url, "filename": name}
        except Exception as exc:  # noqa: BLE001
            return False, str(exc)[:300]
    if IS_VERCEL:
        return False, "Set STORYBLOK_PERSONAL_TOKEN to upload media."
    try:
        hdir = os.path.join(DATA, "hl")
        os.makedirs(hdir, exist_ok=True)
        with open(os.path.join(hdir, name), "wb") as fh:
            fh.write(raw)
        return True, {"ok": True, "url": "/data/hl/" + name, "filename": name}
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)[:200]


def _apply_work_visibility(action, uid):
    """Return (ok, updated hidden_works list | error message) for hide_work / unhide_work."""
    uid = str(uid or "").strip()
    if not uid:
        return False, "Missing artwork id."
    org = get_organization()
    hidden = [x for x in (org.get("hidden_works") or []) if isinstance(x, str)]
    if action == "hide_work":
        valid = {it.get("uid") for it in (_read_json(CATALOG_PATH, {}).get("items") or [])}
        if uid not in valid:
            return False, "Unknown artwork."
        if uid not in hidden:
            hidden.append(uid)
    else:
        hidden = [x for x in hidden if x != uid]
    return True, hidden


def save_organization(payload, session=None):
    if not isinstance(payload, dict):
        return False, "Expected a JSON object."
    source = content_source()
    if source == "storyblok":
        if not admin_editing_available():
            return False, "Inline editing is not enabled on this deployment — edit the organisation story in Storyblok."
        if not session or session.get("purpose") != "session":
            return False, "Sign in with your admin wallet to edit content."
        if session.get("sub") not in get_admin_config().get("tezos", []):
            return False, "This wallet is no longer on the admin allowlist."
        if payload.get("action") == "upload_asset":
            return _handle_asset_upload(payload, True)
        if payload.get("action") in ("hide_work", "unhide_work"):
            ok, hid = _apply_work_visibility(payload.get("action"), payload.get("uid"))
            if not ok:
                return False, hid
            payload = {"hidden_works": hid}
        if "handoff_ticks" in payload:
            ticks = _clean_ticks(payload.get("handoff_ticks"))
            if ticks is None:
                return False, "Invalid checklist state."
            try:
                if len(payload) == 1:
                    return _storyblok_save_ticks(ticks)
            except Exception as exc:  # noqa: BLE001
                return False, str(exc)[:300]
        if "rooms" in payload:
            rooms = _clean_rooms(payload.get("rooms"))
            if rooms is None:
                return False, "Invalid rooms configuration."
            try:
                if len(payload) == 1:
                    return _storyblok_save_rooms(rooms)
            except Exception as exc:  # noqa: BLE001
                return False, str(exc)[:300]
        try:
            return _storyblok_save_organization(payload)
        except Exception as exc:  # noqa: BLE001
            return False, str(exc)[:300]
    if source == "readonly":
        return False, "This deployment is read-only. Set STORYBLOK_TOKEN to manage content in Storyblok."
    if "handoff_ticks" in payload:
        ticks = _clean_ticks(payload.get("handoff_ticks"))
        if ticks is None:
            return False, "Invalid checklist state."
        _write_json(HANDOFF_TICKS_PATH, ticks)
        if len(payload) == 1:
            return True, {"ok": True, "ticks": ticks}
    if "rooms" in payload:
        rooms = _clean_rooms(payload.get("rooms"))
        if rooms is None:
            return False, "Invalid rooms configuration."
        _write_json(ROOMS_PATH, rooms)
        with _LOCK:
            _CACHE.pop("rooms", None)
        if len(payload) == 1:
            return True, get_organization()
    if payload.get("action") == "upload_asset":
        return _handle_asset_upload(payload, False)
    if payload.get("action") in ("hide_work", "unhide_work"):
        ok, hid = _apply_work_visibility(payload.get("action"), payload.get("uid"))
        if not ok:
            return False, hid
        org = get_organization()
        org["hidden_works"] = hid
        org["updated_at"] = now_iso()
        _write_json(ORG_PATH, org)
        with _LOCK:
            _CACHE.pop("org", None)
        return True, get_organization()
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
    if "hidden_works" in payload and isinstance(payload["hidden_works"], list):
        all_uids = {it.get("uid") for it in (_read_json(CATALOG_PATH, {}).get("items") or []) if it.get("uid")}
        org["hidden_works"] = list(dict.fromkeys(w for w in payload["hidden_works"] if isinstance(w, str) and w in all_uids))
    if "highlights" in payload:
        org["highlights"] = _clean_highlights(payload.get("highlights"))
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
    # persist: Storyblok draft story when configured; otherwise local JSON (/tmp on Vercel)
    persisted = False
    persist_errors = []
    if content_source() == "storyblok" and _management_token():
        try:
            _storyblok_append_print_order(order)
            order["storage"] = "storyblok"
            persisted = True
        except Exception as exc:  # noqa: BLE001
            persist_errors.append(str(exc)[:180])
    if not persisted and (not IS_VERCEL or content_source() != "storyblok"):
        try:
            existing = _read_json(PRINT_ORDERS_PATH, []) or []
            if not isinstance(existing, list):
                existing = []
            existing.append(order)
            existing = existing[-PRINT_ORDERS_MAX:]
            _write_json(PRINT_ORDERS_PATH, existing)
            order["storage"] = "file"
            persisted = True
        except Exception as exc:  # noqa: BLE001
            persist_errors.append(str(exc)[:180])
    if persist_errors:
        order["persist_error"] = "; ".join(persist_errors)[:240]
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
        "storage": order.get("storage"),
        "persist_error": order.get("persist_error"),
        "message": message,
    }


def list_print_orders(cookie_header=None):
    """Recent print orders for the admin Print tab.

    With Storyblok configured they live in the draft `print-orders` story and are
    only returned to an admin with a valid wallet-signed session cookie (the
    orders contain customer PII). Local dev reads data/print_orders.json.
    """
    if content_source() == "storyblok" and _management_token():
        session = get_admin_session(cookie_header)
        if (not session or session.get("purpose") != "session"
                or session.get("sub") not in get_admin_config().get("tezos", [])):
            return {"ok": False, "auth_required": True, "orders": [],
                    "error": "Sign in with your admin wallet to view print orders."}
        try:
            orders = _storyblok_list_print_orders()
            return {"ok": True, "orders": list(reversed(orders))[:50], "storage": "storyblok"}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "orders": [], "error": str(exc)[:240]}
    if IS_VERCEL:
        return {"ok": True, "orders": [], "storage": "none"}
    return {"ok": True, "orders": list(reversed(_read_json(PRINT_ORDERS_PATH, []) or []))[:50], "storage": "file"}


# ---------------------------------------------------------------- refresh job
_REFRESH = {"running": False, "started_at": None, "finished_at": None, "log": "", "error": None}


GITHUB_REPO_DEFAULT = "rbpollock/janisour-site"
GITHUB_WORKFLOW_DEFAULT = "catalog.yml"


def _github_actions_token():
    return os.environ.get("GITHUB_ACTIONS_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""


def _github_api(method, path, payload=None):
    token = _github_actions_token()
    headers = {
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    return curl_json(method, "https://api.github.com" + path, payload=payload, headers=headers, timeout=30)


def _is_admin_cookie(cookie_header):
    session = get_admin_session(cookie_header)
    return bool(session and session.get("purpose") == "session"
                and session.get("sub") in get_admin_config().get("tezos", []))


def refresh_catalog_async(cookie_header=None):
    """Re-run scripts/catalog.py in the background (local) or dispatch the GitHub
    Actions workflow that rebuilds the catalogue and commits it (Vercel)."""
    if IS_VERCEL:
        if not _is_admin_cookie(cookie_header):
            return {"ok": False, "error": "Sign in with your admin wallet to rescan the catalogue."}
        token = _github_actions_token()
        if not token:
            return {"ok": False, "error": "Automatic rescans run daily via GitHub Actions. To start one from the admin button, add a GITHUB_ACTIONS_TOKEN (fine-grained GitHub token with Actions read/write on rbpollock/janisour-site) to the Vercel environment."}
        repo = os.environ.get("GITHUB_REPO") or GITHUB_REPO_DEFAULT
        workflow = os.environ.get("GITHUB_WORKFLOW_FILE") or GITHUB_WORKFLOW_DEFAULT
        branch = os.environ.get("GITHUB_BRANCH") or "main"
        status, data = _github_api("POST", "/repos/%s/actions/workflows/%s/dispatches" % (repo, workflow), {"ref": branch})
        if status in (201, 204):
            return {"ok": True, "running": True, "started_at": now_iso(), "mode": "github",
                    "note": "Catalogue rescan started on GitHub Actions — the refreshed catalogue deploys automatically when it finishes."}
        msg = ""
        if isinstance(data, dict):
            msg = data.get("message") or data.get("error") or ""
        return {"ok": False, "error": "GitHub Actions could not start the rescan (%s)%s" % (status, ": " + str(msg)[:160] if msg else "")}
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


def refresh_status(cookie_header=None):
    if IS_VERCEL:
        if not _is_admin_cookie(cookie_header):
            return {"ok": False, "auth_required": True, "running": False, "error": "Sign in with your admin wallet to view the rescan status."}
        token = _github_actions_token()
        if not token:
            return {"ok": True, "configured": False, "running": False,
                    "message": "Rescans run daily via GitHub Actions. Set GITHUB_ACTIONS_TOKEN to trigger them from here."}
        repo = os.environ.get("GITHUB_REPO") or GITHUB_REPO_DEFAULT
        workflow = os.environ.get("GITHUB_WORKFLOW_FILE") or GITHUB_WORKFLOW_DEFAULT
        status, data = _github_api("GET", "/repos/%s/actions/workflows/%s/runs?per_page=1" % (repo, workflow))
        if status != 200 or not isinstance(data, dict):
            return {"ok": False, "configured": True, "running": False, "error": "GitHub API error (%s)" % status}
        runs = data.get("workflow_runs") or []
        if not runs:
            return {"ok": True, "configured": True, "running": False}
        r = runs[0]
        running = r.get("status") in ("queued", "in_progress", "waiting", "requested", "pending")
        out = {"ok": True, "configured": True, "running": running,
               "started_at": r.get("created_at"),
               "finished_at": None if running else r.get("updated_at"),
               "url": r.get("html_url"), "conclusion": r.get("conclusion")}
        if not running and r.get("conclusion") not in (None, "success", "cancelled", "skipped"):
            out["error"] = "GitHub Actions run finished with: " + str(r.get("conclusion"))
        return out
    with _LOCK:
        return dict(_REFRESH)
