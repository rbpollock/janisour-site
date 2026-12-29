"""Vercel Python function: /api/print/order"""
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


def _send(handler, status, payload, cache="no-store"):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", cache)
    handler.end_headers()
    handler.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass


    def do_POST(self):
        body = _body(self)
        if body is None:
            return _send(self, 400, {"ok": False, "error": "Invalid JSON body."})
        try:
            res = core.order_print(body)
        except Exception as exc:  # noqa: BLE001
            res = {"ok": False, "error": str(exc)[:300]}
        _send(self, 200 if res.get("ok") else 400, res)
