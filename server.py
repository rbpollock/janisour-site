#!/usr/bin/env python3
"""Local dev server for the Janisour gallery.

Serves the static wall (page.html rendered with share meta), the content admin (/admin) and a JSON API
backed by gallery_core.py:

  GET  /api/catalog        catalogue + editorial organisation
  GET  /api/about          About content (local JSON or Storyblok)
  POST /api/about          save About content (local admin)
  GET  /api/organization   editorial organisation
  POST /api/organization   save organisation (collections order / names / hidden)
  GET  /api/print/options  print sizes, papers, countries
  POST /api/print/quote    price a print
  POST /api/print/order    place a print order (Prodigi or studio request)
  GET  /api/print/orders   recent print requests (local only)
  POST /api/refresh        re-run scripts/catalog.py in the background
  GET  /api/refresh        refresh job status
  GET  /api/health         health + counts

Run: python3 server.py   (http://127.0.0.1:8771)
"""
import gzip
import json
import mimetypes
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

import gallery_core as core

BASE = core.BASE
import importlib.util  # noqa: E402


def _load_admin_config_module():
    spec = importlib.util.spec_from_file_location("janis_admin_config", os.path.join(BASE, "api", "admin", "config.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_admin_config_mod = _load_admin_config_module()


def _load_env_local():
    """Load KEY=VALUE pairs from .env.local (git-ignored) for local dev."""
    path = os.path.join(BASE, ".env.local")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                key, value = key.strip(), value.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = value
    except OSError:
        pass


_load_env_local()
PORT = int(os.environ.get("PORT", "8771"))
HOST = os.environ.get("HOST", "127.0.0.1")

CLEAN_URLS = {
    "/": "page.html",
    "/admin": "admin.html",
    "/admin/": "admin.html",
    "/highlights": "highlights.html",
    "/highlights/": "highlights.html",
    "/room": "gallery.html",
    "/room/": "gallery.html",
    "/gallery": "gallery.html",
    "/gallery/": "gallery.html",
}
MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".mp4": "video/mp4",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
}


def _handoff_authorized(handler):
    if core.content_source() == "local":
        return True
    cookie = handler.headers.get("Cookie")
    sess = core.get_admin_session(cookie)
    if not sess:
        return False
    try:
        return sess.get("sub") in (core.get_admin_config(cookie).get("tezos") or [])
    except Exception:  # noqa: BLE001
        return False


class Handler(BaseHTTPRequestHandler):
    server_version = "JanisourGallery/1.0"
    protocol_version = "HTTP/1.1"

    # -------------------------------------------------------------- helpers
    def _send(self, status, body=b"", content_type="application/json; charset=utf-8", cache="no-store", extra_headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        compressible = content_type.startswith(("application/json", "text/", "application/javascript"))
        use_gzip = compressible and "gzip" in (self.headers.get("Accept-Encoding") or "") and len(body) > 800
        if use_gzip:
            body = gzip.compress(body, compresslevel=6)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, payload, status=200, cache="no-store", extra_headers=None):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8", cache, extra_headers=extra_headers)

    def _error(self, status, message):
        self._json({"ok": False, "error": message}, status=status)

    def _read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > 4 * 1024 * 1024:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return None

    # ------------------------------------------------------------------- GET
    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/"):
            return self._api_get(path, parse_qs(parsed.query))
        if path in ("/", "/index.html"):
            qs = parse_qs(parsed.query)
            work = (qs.get("work") or [""])[0] or None
            country = (qs.get("country") or [""])[0] or self.headers.get("x-vercel-ip-country")
            try:
                html_text = core.render_index_html(work, country=country)
                return self._send(200, html_text.encode("utf-8"), "text/html; charset=utf-8", "no-cache")
            except Exception:  # noqa: BLE001
                pass
        if path in ("/help", "/help/"):
            return self._send(302, b"", "text/plain; charset=utf-8", "no-store", extra_headers=[("Location", "/admin#help")])
        if path in ("/admin/handoff", "/admin/handoff/", "/api/handoff"):
            qs = parse_qs(parsed.query)
            cookie = self.headers.get("Cookie")
            authorized = _handoff_authorized(self)
            if not authorized:
                html_text, status = _admin_config_mod.HANDOFF_DENY_HTML, 403
            else:
                html_text, status = _admin_config_mod.render_handoff((qs.get("lang") or ["en"])[0]), 200
            return self._send(status, html_text.encode("utf-8"), "text/html; charset=utf-8", "no-store",
                              extra_headers=[("Vary", "Cookie"), ("X-Robots-Tag", "noindex, nofollow")])
        return self._static(path)

    def do_HEAD(self):  # noqa: N802
        return self.do_GET()

    # ------------------------------------------------------------------ POST
    def do_POST(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_body()
        if body is None:
            return self._error(400, "Invalid JSON body.")
        try:
            cookie = self.headers.get("Cookie")
            session = core.get_admin_session(cookie)
            if path == "/api/about":
                ok, res = core.save_about(body, session=session)
                status = 200 if ok else (401 if core.is_auth_error(res) else 400)
                return self._json(res if ok else {"ok": False, "error": res}, status=status)
            if path == "/api/organization":
                ok, res = core.save_organization(body, session=session)
                status = 200 if ok else (401 if core.is_auth_error(res) else 400)
                return self._json(res if ok else {"ok": False, "error": res}, status=status)
            if path == "/api/admin/nonce":
                ok, res = core.admin_login_challenge(body.get("address"))
                return self._json(res if ok else {"ok": False, "error": res}, status=200 if ok else 403)
            if path == "/api/admin/session":
                ok, res = core.admin_login_verify(body)
                if not ok:
                    return self._json({"ok": False, "error": res if isinstance(res, str) else "Sign-in failed."}, status=401)
                secure = (self.headers.get("X-Forwarded-Proto") or "") == "https"
                token = res.pop("session", "")
                headers = [("Set-Cookie", core.admin_cookie_header(token, secure))] if token else []
                return self._json(res, status=200, extra_headers=headers)
            if path == "/api/admin/logout":
                secure = (self.headers.get("X-Forwarded-Proto") or "") == "https"
                return self._json({"ok": True}, status=200,
                                  extra_headers=[("Set-Cookie", core.admin_clear_cookie_header(secure))])
            if path == "/api/print/quote":
                res = core.quote_print(body)
                return self._json(res, status=200 if res.get("ok") else 400)
            if path == "/api/print/order":
                res = core.order_print(body)
                return self._json(res, status=200 if res.get("ok") else 400)
            if path == "/api/refresh":
                res = core.refresh_catalog_async(cookie)
                return self._json(res, status=200 if res.get("ok") else 400)
            return self._error(404, "Unknown endpoint.")
        except Exception as exc:  # noqa: BLE001
            return self._error(500, str(exc)[:300])

    # ------------------------------------------------------------------- API
    def _api_get(self, path, query):
        try:
            if path == "/api/catalog":
                return self._json(core.get_catalog())
            if path == "/api/admin/config":
                if (query.get("handoff") or [""])[0] in ("1", "true"):
                    cookie = self.headers.get("Cookie")
                    authorized = _handoff_authorized(self)
                    if (query.get("ticks") or [""])[0] in ("1", "true"):
                        if not authorized:
                            return self._json({"ok": False, "error": "Admins only."}, status=403)
                        return self._json({"ok": True, "ticks": core.get_handoff_ticks()})
                    if not authorized:
                        return self._send(403, _admin_config_mod.HANDOFF_DENY_HTML.encode("utf-8"), "text/html; charset=utf-8", "no-store")
                    return self._send(200, _admin_config_mod.render_handoff((query.get("lang") or ["en"])[0]).encode("utf-8"), "text/html; charset=utf-8", "no-store")
                return self._json(core.get_admin_config(self.headers.get("Cookie")))
            if path == "/api/about":
                return self._json(core.get_about())
            if path == "/api/organization":
                if (query.get("hidden") or [""])[0] == "1":
                    res = core.get_hidden_items(self.headers.get("Cookie"))
                    status = 200 if res.get("ok") else (401 if res.get("auth_required") else 500)
                    return self._json(res, status=status)
                return self._json({"organization": core.get_organization(),
                                   "collections": core.get_catalog()["meta"]["collections"]})
            if path == "/api/print/options":
                return self._json(core.get_print_options())
            if path == "/api/print/orders":
                res = core.list_print_orders(self.headers.get("Cookie"))
                status = 200 if res.get("ok") else (401 if res.get("auth_required") else 500)
                return self._json(res, status=status)
            if path == "/api/refresh":
                res = core.refresh_status(self.headers.get("Cookie"))
                status = 200 if res.get("ok") else (401 if res.get("auth_required") else 500)
                return self._json(res, status=status)
            if path == "/api/health":
                cat = core.get_catalog()
                return self._json({"ok": True, "works": cat["meta"]["totals"].get("works"),
                                   "generated_at": cat["meta"].get("generated_at"),
                                   "print_provider": (os.environ.get("PRINT_PROVIDER") or "studio"),
                                   "storyblok": bool(os.environ.get("STORYBLOK_TOKEN"))})
            return self._error(404, "Unknown endpoint.")
        except Exception as exc:  # noqa: BLE001
            return self._error(500, str(exc)[:300])

    # ---------------------------------------------------------------- static
    def _static(self, path):
        if path in CLEAN_URLS:
            rel = CLEAN_URLS[path]
        else:
            rel = path.lstrip("/")
        # never serve dotfiles, python sources or build directories
        parts = [p for p in rel.split("/") if p]
        if (not parts or any(p.startswith(".") for p in parts)
                or parts[0] in ("scripts", "wallet", "api")
                or rel.endswith(".py") or rel.endswith(".sh")):
            return self._send(404, b"Not found", "text/plain; charset=utf-8")
        target = os.path.normpath(os.path.join(BASE, rel))
        if not target.startswith(BASE + os.sep) and target != BASE:
            return self._send(403, b"Forbidden", "text/plain; charset=utf-8")
        if os.path.isdir(target):
            target = os.path.join(target, "index.html")
        if not os.path.isfile(target):
            return self._send(404, b"Not found", "text/plain; charset=utf-8")
        ext = os.path.splitext(target)[1].lower()
        ctype = MIME.get(ext) or mimetypes.guess_type(target)[0] or "application/octet-stream"
        if rel == "data/catalog.json" or rel == "data/about.json" or rel == "data/organization.json":
            # served through the API; keep raw files out of the public surface only on Vercel, allow locally
            pass
        cache = "public, max-age=86400" if rel.startswith(("data/art/", "vendor/")) or ext in (".webp", ".png", ".ico", ".mp4") else "no-cache"
        with open(target, "rb") as fh:
            body = fh.read()
        # HTTP Range support (video seeking / media elements)
        total = len(body)
        range_hdr = self.headers.get("Range")
        if range_hdr and total:
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr.strip())
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else total - 1
                else:
                    start = max(0, total - int(m.group(2)))
                    end = total - 1
                start = max(0, min(start, total - 1))
                end = max(start, min(end, total - 1))
                part = body[start:end + 1]
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(part)))
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, total))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", cache)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(part)
                return
        return self._send(200, body, ctype, cache, extra_headers=[("Accept-Ranges", "bytes")])

    def log_message(self, fmt, *args):  # noqa: A003
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


def main():
    port = int(os.environ.get("PORT", str(PORT)))
    httpd = ThreadingHTTPServer((HOST, port), Handler)
    httpd.daemon_threads = True
    print("Janisour gallery: http://%s:%d  (admin: /admin)" % (HOST, port))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")


if __name__ == "__main__":
    main()
