"""Vercel Python function: /api/admin/login"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gallery_core as core


def _body(handler):
    try:
        n = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        n = 0
    if n <= 0:
        return {}
    if n > 2 * 1024 * 1024:
        return None
    try:
        return json.loads(handler.rfile.read(n).decode("utf-8"))
    except Exception:
        return None


def _send(handler, status, payload, cache="no-store", extra_headers=None):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", cache)
    for k, v in (extra_headers or []):
        handler.send_header(k, v)
    handler.end_headers()
    handler.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass


    def do_POST(self):
        body = _body(self)
        if body is None:
            return _send(self, 400, {"ok": False, "error": "Invalid JSON body."})
        if not core.IS_VERCEL:
            return _send(self, 200, {"ok": True, "authed": True, "message": "Local development: login not required."})
        if not (os.environ.get("ADMIN_PASSCODE") and os.environ.get("ADMIN_SECRET")):
            return _send(self, 400, {"ok": False, "error": "Set ADMIN_PASSCODE and ADMIN_SECRET in the project environment to enable hosted editing."})
        if not core.verify_admin_passcode(body.get("passcode")):
            return _send(self, 401, {"ok": False, "error": "Incorrect passcode."})
        cookie = core.make_admin_cookie()
        if not cookie:
            return _send(self, 500, {"ok": False, "error": "Could not create an admin session."})
        _send(self, 200, {"ok": True, "authed": True},
              extra_headers=[("Set-Cookie", "%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure" % (core.ADMIN_COOKIE, cookie))])
