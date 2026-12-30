"""Vercel Python function: /api/hidden — admin-only hidden works listing."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gallery_core as core


def _send(handler, status, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def do_GET(self):
        try:
            res = core.get_hidden_items(self.headers.get("Cookie"))
            status = 200 if res.get("ok") else (401 if res.get("auth_required") else 500)
            _send(self, status, res)
        except Exception as exc:  # noqa: BLE001
            _send(self, 500, {"ok": False, "items": [], "error": str(exc)[:300]})
