"""Vercel Python function: /api/handoff (rewritten from /admin/handoff).

Serves the handoff document (English / Farsi) only to signed-in admin wallets.
"""
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gallery_core as core
import handoff_doc


def _authorized(cookie):
    if core.content_source() == "local":
        return True
    return core.get_admin_session(cookie) is not None


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def _serve(self, send_body=True):
        qs = parse_qs(urlparse(self.path).query)
        if _authorized(self.headers.get("Cookie")):
            lang = (qs.get("lang") or ["en"])[0]
            html_text = handoff_doc.render(lang)
            status = 200
        else:
            html_text = handoff_doc.DENY_HTML
            status = 403
        body = html_text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Vary", "Cookie")
        self.send_header("X-Robots-Tag", "noindex, nofollow")
        self.end_headers()
        if send_body:
            self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        self._serve(True)

    def do_HEAD(self):  # noqa: N802
        self._serve(False)
