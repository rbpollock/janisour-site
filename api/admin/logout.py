"""Vercel Python function: POST /api/admin/logout — clear the admin session cookie."""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gallery_core as core


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def do_POST(self):
        secure = bool(os.environ.get("VERCEL")) or (self.headers.get("X-Forwarded-Proto") or "") == "https"
        body = json.dumps({"ok": True}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Set-Cookie", core.admin_clear_cookie_header(secure))
        self.end_headers()
        self.wfile.write(body)
