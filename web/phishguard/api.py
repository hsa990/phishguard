"""The four endpoints, independent of the web server that calls them.

`dispatch` is used by the Vercel functions in ../api and by ../dev_server.py,
so what runs on this PC is what runs online.

    plan       order the inbox. No model, so no passcode.
    start      begin one email
    continue   carry on from a checkpoint
    approve    approve or deny the one action that is waiting
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import threading
import time
from collections import OrderedDict, deque
from typing import Callable

from . import signing
from .email_parser import MAX_RAW, parse_email
from .errors import BadRequest, ClientGone, ProviderError
from .phish_tools import EMAIL_NAME, all_findings, plan_queue
from .providers import get_provider
from .runner import Runner, inputs_digest, new_state

MAX_BODY = 1_500_000
MAX_PLAN_BODY = 3_500_000
MAX_EMAILS = 40

TICKET = {"ticket_id": 20, "email_file": 50, "sender": 320, "subject": 400, "verdict": 12, "severity": 10}
CASE = {"domain": 260, "subject": 400, "verdict": 12, "indicators": 700, "email_file": 50, "decided_at": 40}

# Per address and per server instance. Vercel may run several instances, so this
# slows abuse down rather than stopping it. The passcode is the real gate.
LIMITS = {"plan": (60, 60), "start": (12, 600), "continue": (80, 600), "approve": (60, 600), "passcode": (10, 600)}
_hits: OrderedDict[tuple[str, str], deque] = OrderedDict()
_lock = threading.Lock()


def _limited(bucket: str, client: str, record: bool = True) -> bool:
    most, window = LIMITS[bucket]
    now = time.monotonic()
    with _lock:
        hits = _hits.setdefault((bucket, client), deque())
        _hits.move_to_end((bucket, client))
        while len(_hits) > 5000:
            _hits.popitem(last=False)
        while hits and hits[0] < now - window:
            hits.popleft()
        if len(hits) >= most:
            return True
        if record:
            hits.append(now)
        return False


def _check_passcode(given: str, client: str) -> None:
    expected = os.environ.get("DEMO_PASSCODE", "").strip()
    if len(expected) < 8:
        raise ProviderError("not_configured")
    if _limited("passcode", client, record=False):
        raise BadRequest("Too many wrong passcodes. Wait ten minutes, then try again.", 429, "slow_down")
    same = hmac.compare_digest(hashlib.sha256((given or "").encode("utf-8", "replace")).digest(),
                               hashlib.sha256(expected.encode()).digest())
    if not same:
        _limited("passcode", client)
        raise BadRequest("That passcode is not right.", 401, "passcode")


def _text(value: object, limit: int, what: str) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise BadRequest(f"The {what} is missing or too long.")
    return value


def _records(value: object, shape: dict, most: int, what: str) -> list[dict]:
    if not isinstance(value, list) or len(value) > most:
        raise BadRequest(f"The saved {what} could not be read. Use Reset demo.")
    out = []
    for item in value:
        if not isinstance(item, dict):
            raise BadRequest(f"The saved {what} could not be read. Use Reset demo.")
        out.append({k: _text(item.get(k), limit, f"saved {what}") for k, limit in shape.items()})
    return out


def _email(raw: object) -> str:
    raw = _text(raw, MAX_RAW, "email")
    if not raw.strip():
        raise BadRequest("The email is empty.")
    if len(raw.encode("utf-8", "replace")) > MAX_RAW:
        raise BadRequest("The email is larger than 256 KB.", 413, "too_large")
    return raw


def _name(value: object) -> str:
    if not isinstance(value, str) or not EMAIL_NAME.fullmatch(value):
        raise BadRequest("That email file name is not valid.")
    return value


def _blocklist(value: object) -> list[str]:
    if not isinstance(value, list) or len(value) > 200:
        raise BadRequest("The saved blocklist could not be read. Use Reset demo.")
    return [_text(v, 260, "saved blocklist").lower() for v in value]


def _plan(body: dict) -> dict:
    emails = body.get("emails")
    if not isinstance(emails, dict) or len(emails) > MAX_EMAILS:
        raise BadRequest(f"Send up to {MAX_EMAILS} emails.")
    parsed = {_name(name): parse_email(_email(raw).encode("utf-8", "replace")) for name, raw in emails.items()}
    blocklist = _blocklist(body.get("blocklist", []))
    plan = plan_queue(parsed, _records(body.get("cases", []), CASE, 100, "memory"), blocklist)
    return {"plan": plan, "emails": {name: e.as_dict() for name, e in parsed.items()},
            "findings": {name: [f.as_dict() for f in all_findings(e, blocklist)] for name, e in parsed.items()}}


def _run(endpoint: str, body: dict, emit: Callable[[dict], None], llm=None) -> Callable[[], None]:
    """Validate everything first, so a bad request gets a real status code."""
    raw = _email(body.get("raw"))
    tickets = _records(body.get("tickets", []), TICKET, 200, "tickets")
    cases = _records(body.get("cases", []), CASE, 100, "memory")
    blocklist = _blocklist(body.get("blocklist", []))
    inputs = inputs_digest(raw, tickets, cases, blocklist)
    if endpoint == "start":
        state = new_state(_name(body.get("name")), inputs, body.get("block_requested") is True)
    else:
        state = signing.verify(body.get("token"), "approval" if endpoint == "approve" else "checkpoint")
        if state["inputs"] != inputs:
            raise BadRequest("The email or its records changed during the run, so nothing was done. "
                             "Start the investigation again.", 409, "changed")
        if state["resumes"] > 60:
            raise BadRequest("This run was continued too many times. Start the investigation again.", 409, "too_long")
    decision = body.get("decision")
    if endpoint == "approve" and decision not in ("approve", "deny"):
        raise BadRequest("The decision must be approve or deny.")
    signing.sign({}, "check")                      # fails now, not mid-run, if the secret is missing
    runner = Runner(state, parse_email(raw.encode("utf-8", "replace")), tickets, cases, blocklist,
                    llm or get_provider(), emit)
    if endpoint == "start":
        return runner.start
    if endpoint == "continue":
        return runner.resume
    return lambda: runner.decide(decision == "approve")


def dispatch(endpoint: str, raw_body: bytes, passcode: str, client: str, reply_json, open_stream, llm=None) -> None:
    """reply_json(status, dict) sends one answer. open_stream() returns a function that sends one event."""
    try:
        if _limited(endpoint, client):
            raise BadRequest("Too many requests. Wait a moment, then try again.", 429, "slow_down")
        if endpoint != "plan":
            _check_passcode(passcode, client)
        try:
            body = json.loads(raw_body)
        except (ValueError, RecursionError):
            raise BadRequest("The request could not be read.") from None
        if not isinstance(body, dict):
            raise BadRequest("The request could not be read.")
        if endpoint == "plan":
            return reply_json(200, _plan(body))
        if body.get("check") is True:
            get_provider()
            return reply_json(200, {"ok": True})
        send: list = []
        work = _run(endpoint, body, lambda event: send[0](event), llm)
    except BadRequest as e:
        return reply_json(e.status, {"code": e.code, "message": str(e)})
    except ProviderError as e:
        return reply_json(503, {"code": e.code, "message": e.public})
    except Exception as e:
        print(f"[api] {endpoint} {type(e).__name__}", flush=True)
        return reply_json(500, {"code": "server", "message": "The server hit an unexpected problem."})

    send.append(open_stream())
    try:
        work()
    except ClientGone:
        return
    except BadRequest as e:
        send[0]({"kind": "error", "code": e.code, "message": str(e), "retryable": False})
    except Exception as e:
        # The type only. A traceback could carry email text or a server path.
        print(f"[api] {endpoint} {type(e).__name__}", flush=True)
        send[0]({"kind": "error", "code": "server", "message": "The server hit an unexpected problem.",
                 "retryable": True})
