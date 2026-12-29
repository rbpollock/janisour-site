"""Vercel Python function: renders index.html with per-work Open Graph / Twitter
metadata injected for the requested ?work=<uid> (rewritten from "/" in vercel.json)."""
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gallery_core as core


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # noqa: A003
        pass

    def _serve(self, send_body=True):
        qs = parse_qs(urlparse(self.path).query)
        work = (qs.get("work") or [""])[0] or None
        try:
            html_text = core.render_index_html(work)
            status = 200
        except Exception:  # noqa: BLE001
            try:
                with open(os.path.join(core.BASE, "index.html"), "r", encoding="utf-8") as fh:
                    html_text = fh.read()
            except Exception:
                html_text = "<!doctype html><title>Janis — photographs</title>"
            status = 200
        body = html_text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=60, s-maxage=300")
        self.end_headers()
        if send_body:
            self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        self._serve(True)

    def do_HEAD(self):  # noqa: N802
        self._serve(False)
