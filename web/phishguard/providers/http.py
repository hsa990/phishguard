"""POST JSON with limited retries, using only the standard library."""

from __future__ import annotations

import http.client
import json
import random
import re
import socket
import time
import urllib.error
import urllib.request

from ..errors import ProviderError

MAX_ATTEMPTS = 6            # the free service is often busy for a few seconds at a time
MAX_REPLY = 4 * 1024 * 1024


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """urllib resends headers to the new address, which would hand over the API key."""

    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _retry_delay(headers, body: str) -> float | None:
    value = headers.get("Retry-After") if headers else None
    if value and value.strip().isdigit():
        return float(value)
    match = re.search(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"', body)
    return float(match.group(1)) if match else None


def _classify(status: int, body: str) -> str:
    if status == 429:
        # Google names the quota that ran out. A per-day one will not clear in a minute.
        return "daily_quota" if re.search(r"per_?day", body, re.I) else "rate_limited"
    if status in (401, 403) or (status == 400 and "API_KEY_INVALID" in body):
        return "auth"
    if status == 404:
        return "bad_model"
    if status in (408, 504):
        return "timeout"
    return "overloaded" if status >= 500 else "bad_response"


def _limit_waiting(reply, seconds: float) -> None:
    """The timeout given to `open` is for each wait, so it is lowered as time passes."""
    sock = getattr(getattr(getattr(reply, "fp", None), "raw", None), "_sock", None)
    if sock is not None:
        sock.settimeout(max(seconds, 0.1))


def _read(reply, most: int, give_up: float, clock) -> bytes:
    data = b""
    while len(data) < most:
        left = give_up - clock()
        if left <= 0:
            raise TimeoutError
        _limit_waiting(reply, left)
        piece = reply.read1(min(65_536, most - len(data)))
        if not piece:
            break
        data += piece
    return data


def post_json(url: str, payload: dict, headers: dict, timeout: float, sleep=time.sleep, clock=time.monotonic) -> dict:
    """Returns the decoded reply or raises ProviderError. Never takes longer than `timeout`."""
    data = json.dumps(payload).encode("utf-8")
    give_up = clock() + timeout
    error = ProviderError("timeout")
    for attempt in range(MAX_ATTEMPTS):
        left = give_up - clock()
        if left < 1:
            break
        request = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", **headers})
        delay = None
        try:
            with _opener.open(request, timeout=left) as reply:
                parsed = json.loads(_read(reply, MAX_REPLY, give_up, clock))
                if not isinstance(parsed, dict):
                    raise ValueError
                return parsed
        except urllib.error.HTTPError as e:
            try:
                body = _read(e, 20_000, min(give_up, clock() + 5), clock).decode("utf-8", "replace")
            except (OSError, http.client.HTTPException):
                body = ""                  # the status alone still says enough
            # The status and Google's own short reason are enough to debug with.
            # The body stays out of the log, because it can quote the request.
            print(f"[provider] HTTP {e.code} {_classify(e.code, body)} attempt {attempt + 1}", flush=True)
            delay = _retry_delay(e.headers, body)
            error = ProviderError(_classify(e.code, body), delay)
            if error.code not in ("rate_limited", "overloaded", "timeout"):
                raise error from None
        except (TimeoutError, socket.timeout):
            raise ProviderError("timeout") from None
        except (urllib.error.URLError, ConnectionError, http.client.HTTPException) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise ProviderError("timeout") from None
            error = ProviderError("unreachable")
        except ValueError:
            error = ProviderError("bad_response")
        if attempt == MAX_ATTEMPTS - 1:
            break
        wait = delay if delay is not None else min(2 ** attempt * 2, 15)
        wait += random.uniform(0, 1)
        if clock() + wait > give_up - 5:
            break
        sleep(wait)
    raise error
