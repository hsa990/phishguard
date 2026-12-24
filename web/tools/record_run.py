"""Record a real run with the live model for the "Recorded run" page.

    python tools/record_run.py                 009.eml, and you answer each approval here
    python tools/record_run.py 010.eml         another sample
    python tools/record_run.py --approve-all   approve everything without asking

It refuses to save a run that did not finish, and it cannot use the scripted test model.
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from dev_server import load_env  # noqa: E402

load_env(ROOT / ".env.local")
from phishguard import api  # noqa: E402
from phishguard.email_parser import parse_email  # noqa: E402

names = [a for a in sys.argv[1:] if a.endswith(".eml")]
name, auto = names[0] if names else "009.eml", "--approve-all" in sys.argv
raw = (ROOT / "samples" / name).read_text(encoding="utf-8")
began, events, last, info, token = time.monotonic(), [], {}, {}, None


def on_event(e: dict) -> None:
    global last, token
    last = e
    token = e.get("token", token)          # an unexpected error brings none, so the newest one is kept
    if e["kind"] in ("checkpoint", "waiting", "error"):
        return
    while events and events[-1]["n"] >= e["n"]:
        events.pop()
    events.append({**{k: v for k, v in e.items() if k != "token"}, "t": round((time.monotonic() - began) * 1000)})
    if e["kind"] == "run_started":
        info.update(provider=e["provider"], model=e["model"])
    detail = e.get("name") or e.get("verdict") or e.get("outcome") or ""
    print(f"{events[-1]['t'] / 1000:7.1f}s  {e['kind']:<20} {detail}", flush=True)


def send(endpoint: str, **body) -> None:
    def refuse(status, data):
        raise SystemExit(f"Stopped: {data['message']}")
    payload = {"name": name, "raw": raw, "tickets": [], "cases": [], "blocklist": [], **body}
    api.dispatch(endpoint, json.dumps(payload).encode(), os.environ.get("DEMO_PASSCODE", ""), "recorder", refuse,
                 lambda: on_event)


send("start")
failures, reached = 0, 0             # failures in a row, without a new step in between
while last["kind"] != "finished":
    if last["kind"] == "waiting":
        action = events[-1]
        print(f"\n  {action['name']}  {json.dumps(action['args'], ensure_ascii=False)}")
        yes = auto or input("  Approve? [y/n] ").strip().lower() == "y"
        send("approve", token=token, decision="approve" if yes else "deny")
    elif last["kind"] == "checkpoint" or (last["kind"] == "error" and last.get("retryable") and failures < 6):
        if last["kind"] == "error":
            steps = sum(e["kind"] != "thinking" for e in events)
            failures = failures + 1 if steps <= reached else 1
            reached = steps
            wait = min(last.get("retry_after") or 30, 90)
            print(f"  {last['message']} Waiting {wait:.0f}s.", flush=True)
            time.sleep(wait)
        send("continue", token=token)
    else:
        raise SystemExit(f"Not saved. {last.get('message', 'The run did not finish.')}")

if info["provider"] == "test":
    raise SystemExit("Not saved: that was the test model.")
target = ROOT / "recorded" / f"{Path(name).stem}.json"
target.parent.mkdir(exist_ok=True)
target.write_text(json.dumps({
    "recorded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **info, "name": name,
    "approved_by": "a script" if auto else "the presenter", "email": parse_email(raw.encode()).as_dict(),
    "events": events}, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
print(f"\nSaved {target}")
