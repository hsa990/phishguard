"""One small HTTP handler, shared by the Vercel functions and the local server."""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

from .api import MAX_BODY, MAX_PLAN_BODY, dispatch
from .errors import ClientGone


class ApiHandler(BaseHTTPRequestHandler):
    endpoint = ""

    def log_message(self, *args) -> None:       # no addresses or paths in the log
        pass

    def _head(self, status: int, kind: str, length: int | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        if length is not None:
            self.send_header("Content-Length", str(length))
        else:
            self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

    def _json(self, status: int, data: dict) -> None:
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8", "replace")
        self._head(status, "application/json; charset=utf-8", len(payload))
        self.wfile.write(payload)

    def _stream(self):
        self._head(200, "application/x-ndjson; charset=utf-8")

        def send(event: dict) -> None:
            try:
                self.wfile.write(json.dumps(event).encode() + b"\n")
                self.wfile.flush()
            except OSError:                       # the page was closed: stop spending model calls
                raise ClientGone from None
        return send

    def do_GET(self) -> None:
        self._json(405, {"code": "method", "message": "Use POST."})

    def do_POST(self) -> None:
        self.close_connection = True
        limit = MAX_PLAN_BODY if self.endpoint == "plan" else MAX_BODY
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if not 0 < length <= limit:
            return self._json(413, {"code": "too_large", "message": "The request is empty or too large."})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._json(415, {"code": "type", "message": "Send JSON."})
        # On Vercel this header is set by the platform and cannot be chosen by the visitor.
        client = (self.headers.get("X-Real-Ip") or self.client_address[0] or "unknown").strip()[:64]
        # The page percent-encodes the passcode, because a header can only carry plain ASCII.
        passcode = unquote(self.headers.get("X-Demo-Passcode") or "")
        dispatch(self.endpoint, self.rfile.read(length), passcode, client, self._json, self._stream)
