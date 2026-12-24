"""Signed state: the browser carries the run, but cannot change it.

    token = base64url(zlib(json)) + "." + base64url(HMAC-SHA256)

The signature is checked before a single byte is decompressed or parsed. The
content is readable by its owner, which is fine because it holds no secret. It
is only the visitor's own email run.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import zlib

from .errors import BadRequest, ProviderError

VERSION = 1
TTL = 12 * 3600
MAX_TOKEN = 600_000
MAX_STATE = 4_000_000


def _key() -> bytes:
    secret = os.environ.get("STATE_SECRET", "").strip()
    if len(secret) < 32:
        raise ProviderError("not_configured")
    return hashlib.sha256(b"phishguard-state-v1:" + secret.encode()).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def sign(state: dict, kind: str, now: float | None = None) -> str:
    body = {"v": VERSION, "kind": kind, "exp": int((now or time.time()) + TTL), "state": state}
    data = _b64(zlib.compress(json.dumps(body, separators=(",", ":")).encode(), 6))
    return data + "." + _b64(hmac.new(_key(), data.encode(), hashlib.sha256).digest())


def verify(token: object, kind: str, now: float | None = None) -> dict:
    refused = BadRequest("This run could not be verified, so nothing was done. Start the investigation again.",
                         403, "bad_state")
    if not isinstance(token, str) or len(token) > MAX_TOKEN or not token.isascii() or token.count(".") != 1:
        raise refused
    data, signature = token.split(".")
    expected = _b64(hmac.new(_key(), data.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(signature.encode(), expected.encode()):
        raise refused
    raw = zlib.decompressobj().decompress(base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)), MAX_STATE)
    body = json.loads(raw)
    if body["v"] != VERSION or body["kind"] != kind:
        raise refused
    if body["exp"] < (now or time.time()):
        raise BadRequest("This run is more than 12 hours old. Start the investigation again.", 410, "expired")
    return body["state"]


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()
