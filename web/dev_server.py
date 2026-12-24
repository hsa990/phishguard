"""Run PhishGuard on this PC.

    python dev_server.py            the API and the built site on http://localhost:8000
    python dev_server.py --port N   another port

It calls the same `dispatch` code the Vercel functions use. Secrets are read
from .env.local, which git ignores. It listens on this PC only.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
sys.path.insert(0, str(ROOT))

from phishguard.http_handler import ApiHandler  # noqa: E402

mimetypes.add_type("text/javascript", ".js")     # Windows can have this wrong in the registry
mimetypes.add_type("font/woff2", ".woff2")

# The same security headers as online, so a page that breaks them breaks here first.
HEADERS = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))["headers"][0]["headers"]
ENDPOINTS = {f"/api/{name}": name for name in ("plan", "start", "continue", "approve")}


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, found, value = line.partition("=")
        if found and not key.strip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


class LocalHandler(ApiHandler):
    def end_headers(self) -> None:
        for header in HEADERS:
            if header["key"] != "Strict-Transport-Security":
                self.send_header(header["key"], header["value"])
        super().end_headers()

    def _allowed(self) -> bool:
        # Stops a website you visit from reaching this server through a trick domain name.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        return host in ("localhost", "127.0.0.1")

    def do_POST(self) -> None:
        self.endpoint = ENDPOINTS.get(self.path.split("?")[0], "")
        if not self.endpoint or not self._allowed():
            return self._json(404, {"code": "not_found", "message": "Not found."})
        super().do_POST()

    def do_GET(self) -> None:
        if not self._allowed() or self.path.startswith("/api/"):
            return self._json(404, {"code": "not_found", "message": "Not found."})
        if not DIST.exists():
            return self._json(404, {"code": "not_built", "message": "Run: npm.cmd run build"})
        target = (DIST / self.path.split("?")[0].lstrip("/")).resolve()
        if not target.is_relative_to(DIST) or not target.is_file():
            target = DIST / "index.html"
        data = target.read_bytes()
        self._head(200, mimetypes.guess_type(target.name)[0] or "application/octet-stream", len(data))
        self.wfile.write(data)


def serve(port: int) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", port), LocalHandler)
    server.daemon_threads = True
    print(f"PhishGuard is on http://localhost:{port}  (Ctrl+C stops it)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    options = parser.parse_args()
    load_env(ROOT / ".env.local")
    missing = [k for k in ("DEMO_PASSCODE", "STATE_SECRET") if not os.environ.get(k)]
    if os.environ.get("LLM_PROVIDER", "gemini") == "gemini" and not os.environ.get("GEMINI_API_KEY"):
        missing.append("GEMINI_API_KEY")
    if missing:
        print(f"Not set in .env.local: {', '.join(missing)}. Live runs stay off until they are.", flush=True)
    serve(options.port)
