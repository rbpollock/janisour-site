#!/usr/bin/env python3
"""Build the janisour artwork catalogue from objkt.com and transient.xyz.

Sources
-------
* objkt.com  -> Hasura GraphQL indexer at https://data.objkt.com/v3/graphql
                (tokens where creators include the artist, active listings,
                 holders for owner counts).
* transient.xyz -> public catalogue API at https://api.transient.xyz/v1/catalog
                (NFT records + auction listings) and the token metadata on IPFS.

All remote artwork is mirrored into data/art (detail, ~1600px webp) and
data/art/t (wall thumb, ~480px webp) so the gallery never depends on a live
IPFS gateway. Run again any time; it is incremental and idempotent.

Usage: python3 scripts/catalog.py [--refresh-images] [--skip-images]
"""
import concurrent.futures as cf
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")
ART = os.path.join(DATA, "art")
THUMBS = os.path.join(ART, "t")
RAW_OBJKT = os.path.join(DATA, "raw_objkt.json")
RAW_TRANSIENT = os.path.join(DATA, "raw_transient.json")
CATALOG = os.path.join(DATA, "catalog.json")

OBJKT_GQL = "https://data.objkt.com/v3/graphql"
ARTIST_TEZ = "tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1"
ARTIST_ETH = "0x6ef61fc825bfd93271a7e3e46e30518c8cec2237"
BURN_ADDRESSES = {"tz1burnburnburnburnburnburnburjAYjjX"}
TRANSIENT_USER_ID = 36249

IPFS_GATEWAYS = [
    "https://ipfs.transientusercontent.xyz/ipfs/",
    "https://ipfs.filebase.io/ipfs/",
    "https://gateway.pinata.cloud/ipfs/",
    "https://w3s.link/ipfs/",
    "https://ipfs.io/ipfs/",
    "https://dweb.link/ipfs/",
]

UA = "janisour-gallery/1.0 (artwork catalogue; contact: rbpollock@gmail.com)"

OBJKT_TOKEN_FIELDS = """
  pk token_id fa_contract name description artifact_uri display_uri thumbnail_uri
  mime supply timestamp lowest_ask highest_offer
  creators { creator_address holder { alias } }
  fa { name }
  holders { holder_address quantity }
  listings_active { id price currency_id marketplace_contract seller_address amount amount_left bigmap_key }
"""


def run(cmd, timeout=120):
    p = subprocess.run(cmd, capture_output=True, timeout=timeout)
    return p.returncode, p.stdout, p.stderr


def curl(url, timeout=90, headers=None):
    """Fetch a URL with curl; returns bytes or None."""
    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        out = tmp.name
    cmd = ["curl", "-sSL", "--compressed", "-m", str(timeout), "-A", UA, "-o", out, "-w", "%{http_code}"]
    for h in headers or []:
        cmd += ["-H", h]
    cmd.append(url)
    try:
        code, stdout, _ = run(cmd, timeout=timeout + 15)
        status = stdout.decode().strip()[-3:] if stdout else "000"
        if code == 0 and status == "200":
            with open(out, "rb") as fh:
                data = fh.read()
            return data if data else None
        return None
    except Exception:
        return None
    finally:
        try:
            os.remove(out)
        except OSError:
            pass


def gql(query, variables=None):
    payload = json.dumps({"query": query, "variables": variables or {}})
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tmp:
        tmp.write(payload)
        path = tmp.name
    try:
        for attempt in range(3):
            with tempfile.NamedTemporaryFile(delete=False) as outf:
                out = outf.name
            cmd = ["curl", "-sS", "-m", "120", "-H", "Content-Type: application/json",
                   "--data-binary", "@" + path, "-o", out, OBJKT_GQL]
            code, _, err = run(cmd, timeout=130)
            if code == 0:
                with open(out, "rb") as fh:
                    raw = fh.read()
                os.remove(out)
                try:
                    data = json.loads(raw)
                except Exception:
                    data = None
                if data and "errors" in data:
                    raise RuntimeError("objkt GraphQL errors: %s" % data["errors"][:2])
                if data and "data" in data:
                    return data["data"]
            time.sleep(2 + attempt * 2)
        raise RuntimeError("objkt GraphQL request failed")
    finally:
        try:
            os.remove(path)
        except OSError:
            pass


# --------------------------------------------------------------------- fetch
def fetch_objkt(force=False):
    if os.path.exists(RAW_OBJKT) and not force:
        with open(RAW_OBJKT) as fh:
            cached = json.load(fh)
        if cached.get("_artist") == ARTIST_TEZ and cached.get("tokens"):
            print("objkt: using cached raw (%d tokens)" % len(cached["tokens"]))
            return cached["tokens"]
    tokens, seen, offset = [], set(), 0
    page = 500
    query = """
      query($offset: Int!, $limit: Int!) {
        token(where: {creators: {creator_address: {_eq: "%s"}}},
              order_by: {timestamp: desc}, limit: $limit, offset: $offset) {
          %s
        }
      }""" % (ARTIST_TEZ, OBJKT_TOKEN_FIELDS)
    while True:
        data = gql(query, {"offset": offset, "limit": page})
        batch = data.get("token", [])
        for t in batch:
            if t["pk"] not in seen:
                seen.add(t["pk"])
                tokens.append(t)
        print("objkt: fetched %d (total %d)" % (len(batch), len(tokens)))
        if len(batch) < page:
            break
        offset += page
        time.sleep(0.2)
    with open(RAW_OBJKT, "w") as fh:
        json.dump({"_artist": ARTIST_TEZ, "_fetched_at": now_iso(), "tokens": tokens}, fh)
    return tokens


def fetch_transient(force=False):
    if os.path.exists(RAW_TRANSIENT) and not force:
        with open(RAW_TRANSIENT) as fh:
            cached = json.load(fh)
        if cached.get("results") is not None:
            print("transient: using cached raw (%d nfts)" % len(cached["results"]))
            return cached["results"]
    url = ("https://api.transient.xyz/v1/catalog/nfts?user_id=%d&order=-created_at"
           "&limit=100&offset=0&expand=auction_listings%%2Cstacks_drops%%2Clast_owner&count=true"
           % TRANSIENT_USER_ID)
    raw = curl(url, timeout=60)
    if not raw:
        print("transient: API fetch failed")
        return []
    data = json.loads(raw)
    results = data.get("results", [])
    # paginate if needed
    offset, count = 100, data.get("count") or len(results)
    while len(results) < count:
        u = ("https://api.transient.xyz/v1/catalog/nfts?user_id=%d&order=-created_at"
             "&limit=100&offset=%d&expand=auction_listings%%2Cstacks_drops%%2Clast_owner&count=true"
             % (TRANSIENT_USER_ID, offset))
        r = curl(u, timeout=60)
        if not r:
            break
        more = json.loads(r).get("results", [])
        if not more:
            break
        results.extend(more)
        offset += 100
    with open(RAW_TRANSIENT, "w") as fh:
        json.dump({"_fetched_at": now_iso(), "count": count, "results": results}, fh)
    print("transient: fetched %d nfts" % len(results))
    return results


# ------------------------------------------------------------------- helpers
def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def ipfs_to_https(uri):
    if not uri:
        return None
    if uri.startswith("ipfs://"):
        return uri.replace("ipfs://", "", 1)
    if uri.startswith("https://ipfs.io/ipfs/"):
        return uri.split("/ipfs/", 1)[1]
    return None


def slugify(text):
    out = []
    for ch in (text or "").lower():
        if ch.isalnum():
            out.append(ch)
        elif out and out[-1] != "-":
            out.append("-")
    return "".join(out).strip("-") or "uncategorised"


def fmt_tez(mutez):
    if mutez is None:
        return None
    return round(int(mutez) / 1_000_000, 2)


def fmt_eth(wei):
    if wei in (None, "", "0", 0):
        return None
    return round(int(wei) / 1e18, 4)


def natural_key(s):
    import re
    return [int(x) if x.isdigit() else x.lower() for x in re.split(r"(\d+)", str(s or ""))]


# --------------------------------------------------------------- normalise
def normalize_objkt(t):
    pk = t["pk"]
    uid = "objkt-%s" % pk
    listings = t.get("listings_active") or []
    tez_listings = sorted([l for l in listings if l.get("currency_id") == 1],
                          key=lambda l: l.get("price") or 0)
    listing = None
    if tez_listings:
        l = tez_listings[0]
        listing = {
            "platform": "objkt",
            "ask_id": int(l["bigmap_key"]) if l.get("bigmap_key") is not None else None,
            "listing_id": int(l["id"]),
            "price_mutez": int(l["price"]) if l.get("price") is not None else None,
            "price": fmt_tez(l.get("price")),
            "currency": "XTZ",
            "marketplace_contract": l.get("marketplace_contract"),
            "seller": l.get("seller_address"),
            "amount_left": l.get("amount_left"),
            "url": "https://objkt.com/tokens/%s/%s" % (t["fa_contract"], t["token_id"]),
        }
    elif listings:
        l = listings[0]
        listing = {
            "platform": "objkt",
            "ask_id": int(l["bigmap_key"]) if l.get("bigmap_key") is not None else None,
            "listing_id": int(l["id"]),
            "price_mutez": int(l["price"]) if l.get("price") is not None else None,
            "price": fmt_tez(l.get("price")),
            "currency": "currency:%s" % l.get("currency_id"),
            "marketplace_contract": l.get("marketplace_contract"),
            "seller": l.get("seller_address"),
            "amount_left": l.get("amount_left"),
            "url": "https://objkt.com/tokens/%s/%s" % (t["fa_contract"], t["token_id"]),
        }
    raw_holders = t.get("holders") or []
    holders = []
    burned_qty = 0
    for h in raw_holders:
        addr = h.get("holder_address")
        try:
            qty = int(h.get("quantity") or 0)
        except (TypeError, ValueError):
            qty = 0
        if addr in BURN_ADDRESSES:
            burned_qty += qty
            continue
        if qty > 0:  # objkt's holders query includes zero-balance creators
            holders.append({"address": addr, "quantity": qty})
    burned = (len(holders) == 0 and burned_qty > 0)
    creators = []
    for c in t.get("creators") or []:
        creators.append({
            "address": c["creator_address"],
            "name": (c.get("holder") or {}).get("alias") or c["creator_address"][:10] + "…",
            "role": "artist" if c["creator_address"] == ARTIST_TEZ else "collaborator",
        })
    artists = [c["name"] for c in creators if c["role"] == "artist"]
    others = [c["name"] for c in creators if c["role"] != "artist"]
    collection = ((t.get("fa") or {}).get("name") or "Uncategorised").strip()
    return {
        "uid": uid,
        "platform": "objkt",
        "contract": t["fa_contract"],
        "token_id": str(t["token_id"]),
        "name": (t.get("name") or "Untitled #%s" % t["token_id"]).strip(),
        "description": (t.get("description") or "").strip(),
        "collection": collection,
        "collection_slug": slugify(collection),
        "mime": t.get("mime") or "image/jpeg",
        "media_type": "image" if (t.get("mime") or "image/").startswith("image/") else (t.get("mime") or "").split("/")[0],
        "supply": int(t.get("supply") or 1),
        "owners": len(holders),
        "holders": holders,
        "burned": burned,
        "created_at": t.get("timestamp"),
        "creators": creators,
        "artist": artists[0] if artists else "Janis",
        "collaborators": others,
        "artifact_uri": t.get("artifact_uri"),
        "display_uri": t.get("display_uri"),
        "thumbnail_uri": t.get("thumbnail_uri"),
        "highest_offer_mutez": t.get("highest_offer"),
        "highest_offer": fmt_tez(t.get("highest_offer")),
        "listing": listing,
        "url": "https://objkt.com/tokens/%s/%s" % (t["fa_contract"], t["token_id"]),
        "platform_url": "https://objkt.com/@janisour33/created",
    }


def normalize_transient(item):
    uid = "transient-%s" % item["id"]
    contract = (item.get("nft_contract") or {}).get("address", {}).get("raw_address", "")
    collection = ((item.get("nft_contract") or {}).get("name") or "Learning to Stay").strip()
    meta = {}
    if item.get("metadata_uri"):
        raw = curl(item["metadata_uri"], timeout=45)
        if raw:
            try:
                meta = json.loads(raw)
            except Exception:
                meta = {}
    desc = (meta.get("description") or "").strip()
    listing = None
    for a in item.get("auction_listings") or []:
        if a.get("auction_state") != "LIVE":
            continue
        price_wei = int(a.get("buy_now_price") or 0) or int(a.get("reserve_price") or 0)
        listing = {
            "platform": "transient",
            "type": a.get("type"),
            "auction_id": a.get("onchain_id"),
            "auction_address": (a.get("auction_address") or {}).get("raw_address"),
            "price_wei": price_wei,
            "price": fmt_eth(price_wei),
            "currency": "ETH",
            "seller": (a.get("seller_address") or {}).get("raw_address"),
            "ends_at": a.get("end_at"),
            "url": "https://www.transient.xyz" + item.get("uri", ""),
        }
        if a.get("buy_now_price"):
            listing["buy_now_wei"] = int(a["buy_now_price"])
        break
    owner = ((item.get("last_owner") or {}).get("address")) or None
    return {
        "uid": uid,
        "platform": "transient",
        "contract": contract,
        "token_id": str(item.get("token_id")),
        "name": (item.get("name") or "Untitled").strip(),
        "description": desc,
        "collection": collection,
        "collection_slug": slugify(collection),
        "mime": item.get("image_mime_type") or "image/jpeg",
        "media_type": "image",
        "supply": 1,
        "owners": 1,
        "holders": [{"address": owner, "quantity": 1}] if owner else [],
        "burned": False,
        "created_at": item.get("created_at"),
        "creators": [{"address": ARTIST_ETH, "name": "Janis", "role": "artist"}],
        "artist": "Janis",
        "collaborators": [],
        "artifact_uri": item.get("image_uri"),
        "display_uri": item.get("image_uri"),
        "thumbnail_uri": item.get("image_uri"),
        "dimensions": ((meta.get("media") or {}).get("dimensions") if isinstance(meta.get("media"), dict) else None),
        "attributes": meta.get("attributes") or [],
        "highest_offer": None,
        "listing": listing,
        "url": "https://www.transient.xyz" + (item.get("uri") or ""),
        "platform_url": "https://www.transient.xyz/@Janisour33/created",
    }


# ------------------------------------------------------------------- images
def fetch_bytes(url_candidates, timeout=60):
    for url in url_candidates:
        if not url:
            continue
        data = curl(url, timeout=timeout)
        if data and len(data) > 512:
            return data
    return None


def save_image(data, uid, force=False):
    dest = os.path.join(ART, uid + ".webp")
    thumb = os.path.join(THUMBS, uid + ".webp")
    if not force and os.path.exists(dest) and os.path.exists(thumb):
        try:
            with Image.open(dest) as im:
                return {"width": im.width, "height": im.height}
        except Exception:
            pass
    try:
        with tempfile.NamedTemporaryFile(suffix=".img", delete=False) as tf:
            tf.write(data)
            src = tf.name
        with Image.open(src) as im:
            im = im.convert("RGB")
            w, h = im.size
            # detail ~1600px on the long edge
            big = im.copy()
            big.thumbnail((1600, 1600), Image.LANCZOS)
            big.save(dest, "WEBP", quality=84, method=4)
            # wall thumb ~480px
            small = im.copy()
            small.thumbnail((480, 480), Image.LANCZOS)
            small.save(thumb, "WEBP", quality=74, method=4)
        os.remove(src)
        return {"width": w, "height": h}
    except Exception as exc:
        print("  ! image decode failed for %s: %s" % (uid, exc))
        return None


def candidate_urls(entry):
    uris = [entry.get("display_uri"), entry.get("thumbnail_uri"), entry.get("artifact_uri")]
    # transient image_uri is already https; objkt ones are ipfs://
    out = []
    for uri in uris:
        if not uri:
            continue
        if uri.startswith("http"):
            out.append(uri)
        else:
            path = ipfs_to_https(uri)
            if path:
                out.extend(g + path for g in IPFS_GATEWAYS)
    return out


def process_images(entries, force=False, skip=False):
    os.makedirs(ART, exist_ok=True)
    os.makedirs(THUMBS, exist_ok=True)
    if skip:
        for e in entries:
            dest = os.path.join(ART, e["uid"] + ".webp")
            if os.path.exists(dest):
                try:
                    with Image.open(dest) as im:
                        e["image"] = {"detail": "data/art/%s.webp" % e["uid"],
                                      "thumb": "data/art/t/%s.webp" % e["uid"],
                                      "width": im.width, "height": im.height}
                except Exception:
                    pass
        return entries

    def work(e):
        dest = os.path.join(ART, e["uid"] + ".webp")
        thumb = os.path.join(THUMBS, e["uid"] + ".webp")
        if not force and os.path.exists(dest) and os.path.exists(thumb):
            try:
                with Image.open(dest) as im:
                    return e["uid"], {"width": im.width, "height": im.height}, "cached"
            except Exception:
                pass
        data = fetch_bytes(candidate_urls(e))
        if not data:
            return e["uid"], None, "failed"
        dims = save_image(data, e["uid"], force=True)
        return e["uid"], dims, "ok" if dims else "failed"

    todo = entries
    results = {}
    with cf.ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(work, e): e for e in todo}
        done = 0
        for fut in cf.as_completed(futs):
            uid, dims, status = fut.result()
            results[uid] = dims
            done += 1
            if done % 25 == 0 or done == len(todo):
                print("images: %d/%d" % (done, len(todo)))
    for e in entries:
        dims = results.get(e["uid"])
        if dims:
            e["image"] = {"detail": "data/art/%s.webp" % e["uid"],
                          "thumb": "data/art/t/%s.webp" % e["uid"],
                          "width": dims["width"], "height": dims["height"]}
        else:
            e["image"] = None
    return entries


# ------------------------------------------------------------------- videos
VIDEO_DIR = os.path.join(ART, "v")


def video_cid(entry):
    uri = entry.get("artifact_uri") or ""
    if uri.startswith("ipfs://"):
        return uri.replace("ipfs://", "", 1).strip("/")
    if "/ipfs/" in uri:
        return uri.split("/ipfs/", 1)[1].strip("/")
    return None


def video_filename(entry):
    cid = video_cid(entry)
    if cid:
        safe = "".join(ch for ch in cid if ch.isalnum() or ch in "-_")
        if safe:
            return safe + ".mp4"
    return entry["uid"] + ".mp4"


def transcode_video(src, dest):
    """Re-encode to a web-friendly H.264 mp4 (<=1280px long edge, faststart)."""
    if not shutil.which("ffmpeg"):
        return False
    tmp = dest + ".tmp.mp4"
    vf = "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", vf,
           "-c:v", "libx264", "-preset", "medium", "-crf", "26", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", "-c:a", "aac", "-b:a", "96k", tmp]
    code, _, err = run(cmd, timeout=600)
    if code == 0 and os.path.exists(tmp) and os.path.getsize(tmp) > 2048:
        os.replace(tmp, dest)
        return True
    try:
        os.remove(tmp)
    except OSError:
        pass
    print("  ! video transcode failed for %s: %s"
          % (os.path.basename(dest), (err or b"").decode("utf-8", "replace")[-200:]))
    return False


def process_videos(entries, force=False, skip=False):
    """Mirror video works locally (deduped by IPFS CID) as web-friendly mp4."""
    os.makedirs(VIDEO_DIR, exist_ok=True)
    for e in entries:
        e["video"] = None
    targets = {}
    for e in entries:
        if (e.get("mime") or "").startswith("video/") or e.get("media_type") == "video":
            targets.setdefault(video_filename(e), []).append(e)
    if not targets:
        return entries

    def work(fn, group):
        dest = os.path.join(VIDEO_DIR, fn)
        if skip:
            return fn, ("cached" if os.path.exists(dest) else "failed")
        if not force and os.path.exists(dest) and os.path.getsize(dest) > 2048:
            return fn, "cached"
        e = group[0]
        candidates = []
        for uri in (e.get("artifact_uri"), e.get("display_uri")):
            if not uri:
                continue
            if uri.startswith("http"):
                candidates.append(uri)
            else:
                path = ipfs_to_https(uri)
                if path:
                    candidates.extend(g + path for g in IPFS_GATEWAYS)
        data = fetch_bytes(candidates, timeout=240)
        if not data:
            print("  ! video download failed for %s" % e["uid"])
            return fn, "failed"
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tf:
            tf.write(data)
            src = tf.name
        try:
            ok = transcode_video(src, dest)
            if not ok and data[4:8] == b"ftyp":
                os.replace(src, dest)
                ok = os.path.exists(dest)
            if ok:
                print("  video %s: %.1f MB -> %.1f MB"
                      % (fn[:28], len(data) / 1e6, os.path.getsize(dest) / 1e6))
            else:
                print("  ! video %s could not be converted" % e["uid"])
        finally:
            if os.path.exists(src):
                try:
                    os.remove(src)
                except OSError:
                    pass
        return fn, ("ok" if os.path.exists(dest) and os.path.getsize(dest) > 2048 else "failed")

    results = {}
    with cf.ThreadPoolExecutor(max_workers=3) as pool:
        futs = {pool.submit(work, fn, group): fn for fn, group in targets.items()}
        for fut in cf.as_completed(futs):
            fn, status = fut.result()
            results[fn] = status
    for fn, group in targets.items():
        if results.get(fn) in ("ok", "cached"):
            for e in group:
                e["video"] = {"src": "data/art/v/" + fn, "mime": "video/mp4",
                              "bytes": os.path.getsize(os.path.join(VIDEO_DIR, fn))}
    print("videos: %d files for %d works -> %s"
          % (len(targets), sum(len(g) for g in targets.values()), VIDEO_DIR))
    return entries


# -------------------------------------------------------------------- build
def build(refresh_images=False, skip_images=False, refresh_videos=False, skip_videos=False):
    os.makedirs(DATA, exist_ok=True)
    objkt_tokens = fetch_objkt(force=True)
    transient_items = fetch_transient(force=True)

    entries = [normalize_objkt(t) for t in objkt_tokens]
    entries += [normalize_transient(i) for i in transient_items]
    entries.sort(key=lambda e: (e.get("created_at") or ""), reverse=True)

    entries = process_images(entries, force=refresh_images, skip=skip_images)
    entries = process_videos(entries, force=refresh_videos, skip=skip_videos)

    # stable ids
    for e in entries:
        e["slug"] = e["uid"]

    collections = {}
    for e in entries:
        c = collections.setdefault(e["collection_slug"], {
            "slug": e["collection_slug"], "name": e["collection"],
            "count": 0, "platforms": set(),
        })
        c["count"] += 1
        c["platforms"].add(e["platform"])
    col_list = []
    for c in collections.values():
        c["platforms"] = sorted(c["platforms"])
        col_list.append(c)
    col_list.sort(key=lambda c: (-c["count"], natural_key(c["name"])))

    platforms = {}
    for e in entries:
        p = platforms.setdefault(e["platform"], {"count": 0, "for_sale": 0})
        p["count"] += 1
        if e.get("listing"):
            p["for_sale"] += 1

    missing = [e["uid"] for e in entries if not e.get("image")]
    payload = {
        "meta": {
            "generated_at": now_iso(),
            "artist": {
                "name": "Janis",
                "handle": "janisour33",
                "bio": "I use my camera to express my feelings and thoughts.",
                "bio_long": "I turn what I cannot say into photographs.",
                "tezos": ARTIST_TEZ,
                "ethereum": ARTIST_ETH,
                "links": {
                    "objkt": "https://objkt.com/@janisour33/created",
                    "transient": "https://www.transient.xyz/@Janisour33/created",
                    "x": "https://x.com/janisour33",
                    "linktree": "https://linktr.ee/janisour",
                },
            },
            "totals": {
                "works": len(entries),
                "objkt": platforms.get("objkt", {}).get("count", 0),
                "transient": platforms.get("transient", {}).get("count", 0),
                "for_sale": sum(1 for e in entries if e.get("listing")),
                "collections": len(col_list),
                "images_missing": len(missing),
                "videos": sum(1 for e in entries if e.get("video")),
            },
            "platforms": platforms,
            "collections": col_list,
        },
        "items": entries,
    }
    with open(CATALOG, "w") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    print("catalog: %d works, %d collections, %d missing images -> %s"
          % (len(entries), len(col_list), len(missing), CATALOG))
    if missing:
        print("missing images:", ", ".join(missing[:20]))


if __name__ == "__main__":
    args = set(sys.argv[1:])
    build(refresh_images="--refresh-images" in args, skip_images="--skip-images" in args,
          refresh_videos="--refresh-videos" in args, skip_videos="--skip-videos" in args)
