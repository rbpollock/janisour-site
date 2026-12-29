"""Vercel Python function: admin wallet sign-in endpoints (rewritten from
/api/admin/nonce, /api/admin/session and /api/admin/logout in vercel.json —
one function keeps the deployment under the 12-function plan limit)."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gallery_core as core


def _body(handler):
    try:
        n = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        n = 0
    if n <= 0:
        return {}
    if n > 1024 * 1024:
        return None
    try:
        return json.loads(handler.rfile.read(n).decode("utf-8"))
    except Exception:
        return None


def _send(handler, status, payload, extra_headers=None):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    for k, v in (extra_headers or []):
        handler.send_header(k, v)
    handler.end_headers()
    handler.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def _action(self):
        qs = parse_qs(urlparse(self.path).query)
        action = (qs.get("action") or [""])[0]
        if action:
            return action
        path = urlparse(self.path).path.rstrip("/")
        return path.rsplit("/", 1)[-1] if path else ""

    def do_POST(self):
        action = self._action()
        secure = bool(os.environ.get("VERCEL")) or (self.headers.get("X-Forwarded-Proto") or "") == "https"
        try:
            if action == "logout":
                return _send(self, 200, {"ok": True}, [("Set-Cookie", core.admin_clear_cookie_header(secure))])
            body = _body(self)
            if body is None:
                return _send(self, 400, {"ok": False, "error": "Invalid JSON body."})
            if action == "nonce":
                ok, res = core.admin_login_challenge(body.get("address"))
                return _send(self, 200 if ok else 403, res if ok else {"ok": False, "error": res})
            if action == "session":
                ok, res = core.admin_login_verify(body)
                if not ok:
                    return _send(self, 401, {"ok": False, "error": res if isinstance(res, str) else "Sign-in failed."})
                token = res.pop("session", "")
                headers = [("Set-Cookie", core.admin_cookie_header(token, secure))] if token else []
                return _send(self, 200, res, headers)
            return _send(self, 404, {"ok": False, "error": "Unknown admin auth action."})
        except Exception as exc:  # noqa: BLE001
            _send(self, 500, {"ok": False, "error": str(exc)[:300]})
