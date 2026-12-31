#!/usr/bin/env python3
"""Set up the Storyblok space for the Janisour gallery.

Creates (idempotently) the content types and stories the site reads:

  content types
    social_link  (nestable) label + url, used inside about.links
    about        title, name, handle, tagline, paragraphs, links (bloks),
                 contact, footer
    organisation collection_order, collection_renames, hidden_collections,
                 default_platform, default_collection, default_sort,
                 default_sale

  stories (published)
    about         seeded from data/about.json
    organisation  seeded from data/organization.json

Then fetches the space's access tokens, picks the public token and writes
.env.local with STORYBLOK_TOKEN=<public token> + STORYBLOK_SPACE_ID=<space>.

Needs a Storyblok personal access token with access to the space:

  STORYBLOK_PERSONAL_TOKEN=sbp_...  python3 scripts/storyblok_setup.py

Options: --space <id> (default 297555447568250), --reset (overwrite existing
story content with the local seed), --no-env (do not write .env.local).
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import uuid

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "data")
ENV_FILE = os.path.join(BASE, ".env.local")
DEFAULT_SPACE = "297555447568250"
MAPI = "https://mapi.storyblok.com/v1"


def curl_json(method, url, token, payload=None, timeout=40):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tf:
        if payload is not None:
            json.dump(payload, tf)
        body_path = tf.name
    with tempfile.NamedTemporaryFile(delete=False) as of:
        out_path = of.name
    cmd = ["curl", "-sS", "-m", str(timeout), "-X", method, "-o", out_path, "-w", "%{http_code}",
           "-H", "Authorization: " + token, "-H", "Content-Type: application/json"]
    if payload is not None:
        cmd += ["--data-binary", "@" + body_path]
    cmd.append(url)
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout + 10)
        status = int(p.stdout.decode().strip() or "0") if p.returncode == 0 else 0
        raw = open(out_path, "rb").read() if os.path.exists(out_path) else b""
        try:
            data = json.loads(raw) if raw else None
        except Exception:
            data = {"raw": raw[:400].decode("utf-8", "replace")}
        return status, data
    finally:
        for path in (body_path, out_path):
            try:
                os.remove(path)
            except OSError:
                pass


def _read(path, default):
    try:
        return json.load(open(path))
    except Exception:
        return default


# --------------------------------------------------------------- components
ABOUT_SCHEMA = {
    "title": {"type": "text", "pos": 0, "display_name": "Kicker / title"},
    "name": {"type": "text", "pos": 1, "display_name": "Name (large heading)"},
    "handle": {"type": "text", "pos": 2, "display_name": "Handle"},
    "tagline": {"type": "text", "pos": 3, "display_name": "Tagline"},
    "paragraphs": {"type": "textarea", "pos": 4, "display_name": "Paragraphs (blank line between)"},
    "links": {
        "type": "bloks", "pos": 5, "display_name": "Links",
        "restrict_components": True, "component_whitelist": ["social_link"],
    },
    "contact": {"type": "text", "pos": 6, "display_name": "Contact line (optional)"},
    "footer": {"type": "text", "pos": 7, "display_name": "Footer line"},
}

ORG_SCHEMA = {
    "collection_order": {"type": "textarea", "pos": 0, "display_name": "Collection order (one slug per line)"},
    "collection_renames": {"type": "textarea", "pos": 1, "display_name": "Renames (slug | Display name per line)"},
    "hidden_collections": {"type": "textarea", "pos": 2, "display_name": "Hidden collections (one slug per line)"},
    "default_platform": {
        "type": "option", "pos": 3, "display_name": "Default platform", "default_value": "all",
        "options": [{"value": "all", "name": "All platforms"}, {"value": "objkt", "name": "objkt.com"},
                    {"value": "transient", "name": "transient.xyz"}],
    },
    "default_collection": {"type": "text", "pos": 4, "display_name": "Default collection (slug or all)", "default_value": "all"},
    "default_sort": {
        "type": "option", "pos": 5, "display_name": "Default sort", "default_value": "newest",
        "options": [{"value": "newest", "name": "Newest"}, {"value": "oldest", "name": "Oldest"},
                    {"value": "az", "name": "A–Z"}, {"value": "price_asc", "name": "Price low → high"},
                    {"value": "price_desc", "name": "Price high → low"}],
    },
    "default_sale": {"type": "boolean", "pos": 6, "display_name": "For sale only by default"},
    "admin_tezos": {"type": "textarea", "pos": 7, "display_name": "Admin wallets — Tezos (one tz… per line)"},
    "admin_ethereum": {"type": "textarea", "pos": 8, "display_name": "Admin wallets — Ethereum (one 0x… per line)"},
    "hidden_works": {"type": "textarea", "pos": 9, "display_name": "Hidden works (one uid per line — managed by the site)"},
    "highlights": {"type": "bloks", "pos": 10, "display_name": "Highlights / awards / accomplishments",
                   "restrict_components": True, "component_whitelist": ["highlight"]},
    "rooms_json": {"type": "textarea", "pos": 11, "display_name": "Gallery rooms (JSON — managed by the /room editor)"},
    "handoff_ticks_json": {"type": "textarea", "pos": 12, "display_name": "Handoff checklist ticks (JSON — managed by the site)"},
}

HIGHLIGHT_SCHEMA = {
    "slug": {"type": "text", "pos": 0, "display_name": "Slug (set by the site from the title)"},
    "title": {"type": "text", "pos": 1, "display_name": "Title"},
    "date": {"type": "text", "pos": 2, "display_name": "Date (e.g. 2024, November 2026)"},
    "short": {"type": "textarea", "pos": 3, "display_name": "Short version (shown on the floating grid block)"},
    "description": {"type": "textarea", "pos": 4, "display_name": "Description"},
    "photos": {"type": "textarea", "pos": 5, "display_name": "Photos (one per line: url | caption)"},
    "quotes": {"type": "textarea", "pos": 6, "display_name": "Testimonials / quotes (one per line: quote | attribution)"},
    "links": {"type": "textarea", "pos": 7, "display_name": "Links (one per line: label | https://…)"},
    "videos": {"type": "textarea", "pos": 8, "display_name": "Videos (one per line: url | caption)"},
    "translations": {"type": "textarea", "pos": 9, "display_name": "Translations (JSON — managed by /admin)"},
}

PRINT_ORDERS_SCHEMA = {
    "orders_json": {"type": "textarea", "pos": 0, "display_name": "Print orders (JSON — managed by the site; keep this story unpublished)"},
}

LINK_SCHEMA = {
    "label": {"type": "text", "pos": 0, "display_name": "Label"},
    "url": {"type": "text", "pos": 1, "display_name": "URL"},
}

COMPONENTS = [
    {"name": "social_link", "display_name": "Social link", "is_root": False, "is_nestable": True, "schema": LINK_SCHEMA},
    {"name": "about", "display_name": "About", "is_root": True, "is_nestable": False, "schema": ABOUT_SCHEMA},
    {"name": "highlight", "display_name": "Highlight", "is_root": False, "is_nestable": True, "schema": HIGHLIGHT_SCHEMA},
    {"name": "organisation", "display_name": "Organisation", "is_root": True, "is_nestable": False, "schema": ORG_SCHEMA},
    {"name": "print_orders", "display_name": "Print orders", "is_root": True, "is_nestable": False, "schema": PRINT_ORDERS_SCHEMA},
]


def seed_about_content():
    about = _read(os.path.join(DATA, "about.json"), {})
    links = []
    for l in about.get("links") or []:
        if isinstance(l, dict) and l.get("url"):
            links.append({
                "_uid": str(uuid.uuid4()), "component": "social_link",
                "label": l.get("label") or l["url"], "url": l["url"],
            })
    return {
        "component": "about",
        "title": about.get("title", "About"),
        "name": about.get("name", "Janis"),
        "handle": about.get("handle", "janisour33"),
        "tagline": about.get("tagline", ""),
        "paragraphs": "\n\n".join(about.get("paragraphs") or []),
        "links": links,
        "contact": about.get("contact", ""),
        "footer": about.get("footer", ""),
    }


def seed_org_content():
    org = _read(os.path.join(DATA, "organization.json"), {})
    admins = _read(os.path.join(DATA, "admins.json"), {})
    df = org.get("default_filter") or {}
    renames = org.get("collection_renames") or {}
    order = org.get("collection_order") or []
    if not order:
        cat = _read(os.path.join(DATA, "catalog.json"), {})
        order = [c.get("slug") for c in ((cat.get("meta") or {}).get("collections") or []) if c.get("slug")]
    return {
        "component": "organisation",
        "collection_order": "\n".join(order),
        "collection_renames": "\n".join("%s | %s" % (k, v) for k, v in renames.items()),
        "hidden_collections": "\n".join(org.get("hidden_collections") or []),
        "default_platform": df.get("platform") or "all",
        "default_collection": df.get("collection") or "all",
        "default_sort": df.get("sort") or "newest",
        "default_sale": bool(df.get("sale")),
        "admin_tezos": "\n".join(admins.get("tezos") or []),
        "admin_ethereum": "\n".join(admins.get("ethereum") or []),
        "hidden_works": "\n".join(org.get("hidden_works") or []),
        "highlights": [],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--space", default=os.environ.get("STORYBLOK_SPACE_ID") or DEFAULT_SPACE)
    ap.add_argument("--reset", action="store_true", help="overwrite existing story content with local seeds")
    ap.add_argument("--no-env", action="store_true", help="do not write .env.local")
    args = ap.parse_args()

    token = os.environ.get("STORYBLOK_PERSONAL_TOKEN") or os.environ.get("STORYBLOK_MANAGEMENT_TOKEN")
    if not token:
        print("Missing STORYBLOK_PERSONAL_TOKEN (Storyblok → My account → Personal access tokens).", file=sys.stderr)
        sys.exit(2)
    space = args.space
    base = "%s/spaces/%s" % (MAPI, space)

    # 0. verify space
    status, space_data = curl_json("GET", base, token)
    if status != 200:
        print("Could not read space %s (HTTP %s): %s" % (space, status, str(space_data)[:300]))
        sys.exit(1)
    sp = (space_data or {}).get("space") or {}
    print("Space: %s — %s (plan: %s)" % (sp.get("id"), sp.get("name"), sp.get("plan")))

    # 1. components (content types + nestable block)
    status, comp_data = curl_json("GET", base + "/components?per_page=100", token)
    existing = {}
    if status == 200 and isinstance(comp_data, dict):
        for c in comp_data.get("components") or []:
            existing[c.get("name")] = c
    for comp in COMPONENTS:
        cur = existing.get(comp["name"])
        if cur:
            # keep schema in sync (adds/moves fields) but preserve id/name
            body = {"component": {"display_name": comp["display_name"], "is_root": comp["is_root"],
                                  "is_nestable": comp["is_nestable"], "schema": comp["schema"]}}
            st, res = curl_json("PUT", "%s/components/%s" % (base, cur["id"]), token, body)
            print("  component %-12s %s (HTTP %s)" % (comp["name"], "updated" if st == 200 else "update failed", st))
            if st != 200:
                print("   ", str(res)[:300])
        else:
            st, res = curl_json("POST", base + "/components/", token, {"component": comp})
            print("  component %-12s %s (HTTP %s)" % (comp["name"], "created" if st in (200, 201) else "create failed", st))
            if st not in (200, 201):
                print("   ", str(res)[:300])

    # 2. stories
    status, story_data = curl_json("GET", base + "/stories?per_page=100", token)
    stories = {}
    if status == 200 and isinstance(story_data, dict):
        for s in story_data.get("stories") or []:
            if s.get("slug") in ("about", "organisation"):
                stories[s["slug"]] = s
    seeds = [
        ("about", "About", seed_about_content()),
        ("organisation", "Organisation", seed_org_content()),
    ]
    for slug, name, content in seeds:
        cur = stories.get(slug)
        if not cur:
            st, res = curl_json("POST", base + "/stories", token,
                                {"publish": True, "story": {"name": name, "slug": slug, "content": content}})
            ok = st in (200, 201)
            print("  story %-12s %s (HTTP %s)" % (slug, "created + published" if ok else "create failed", st))
            if not ok:
                print("   ", str(res)[:400])
        elif args.reset:
            st, res = curl_json("PUT", "%s/stories/%s" % (base, cur["id"]), token,
                                {"story": {"name": name, "slug": slug, "content": content}})
            if st == 200:
                st2, res2 = curl_json("GET", "%s/stories/%s/publish" % (base, cur["id"]), token)
                print("  story %-12s updated + published (HTTP %s/%s)" % (slug, st, st2))
            else:
                print("  story %-12s update failed (HTTP %s): %s" % (slug, st, str(res)[:300]))
        else:
            print("  story %-12s exists (id %s) — left untouched (use --reset to reseed)" % (slug, cur.get("id")))

    # 3. access tokens → pick the public token
    status, keys_data = curl_json("GET", base + "/api_keys/", token)
    public_token = None
    if status == 200 and isinstance(keys_data, dict):
        keys = keys_data.get("api_keys") or []
        print("Access tokens found: %d" % len(keys))
        for k in keys:
            name = str(k.get("name") or "")
            level = str(k.get("access_level") or k.get("access") or k.get("type") or "").lower()
            tok = str(k.get("token") or "")
            print("  - %-28s level=%-10s token=%s…" % (name[:28], level or "?", tok[:8]))
            if not public_token and ("public" in level or "public" in name.lower()):
                public_token = tok
    if not public_token:
        # Personal access tokens get 403 on /api_keys ("does not support this token type");
        # the space object exposes its default public token as first_token.
        ft = sp.get("first_token")
        if isinstance(ft, str) and ft:
            public_token = ft
            print("Using space.first_token as the public Content API token (api_keys HTTP %s)." % status)
    if not public_token:
        print("Could not find a public access token. Copy it from Storyblok → Settings → Access Tokens.", file=sys.stderr)
        sys.exit(1)
    print("Public token: %s…" % public_token[:8])

    if not args.no_env:
        lines = []
        if os.path.exists(ENV_FILE):
            lines = [ln for ln in open(ENV_FILE).read().splitlines()
                     if not ln.startswith(("STORYBLOK_TOKEN=", "STORYBLOK_SPACE_ID="))]
        lines += ["STORYBLOK_TOKEN=" + public_token, "STORYBLOK_SPACE_ID=" + space]
        with open(ENV_FILE, "w") as fh:
            fh.write("\n".join(lines) + "\n")
        try:
            os.chmod(ENV_FILE, 0o600)
        except OSError:
            pass
        print("Wrote %s (STORYBLOK_TOKEN + STORYBLOK_SPACE_ID)" % ENV_FILE)

    print("\nDone. Content API check:")
    print("  https://api.storyblok.com/v2/cdn/stories/about?token=%s…&version=published" % public_token[:8])
    print("Add the env vars to Vercel:  STORYBLOK_TOKEN (secret) and STORYBLOK_SPACE_ID=%s" % space)


if __name__ == "__main__":
    main()
