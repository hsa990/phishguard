import json
import os
from pathlib import Path

os.environ["STATE_SECRET"] = "only-for-tests-" * 4
os.environ["DEMO_PASSCODE"] = "test-passcode"

from phishguard import api  # noqa: E402

SAMPLES = Path(__file__).resolve().parent.parent / "samples"


def sample(name: str) -> str:
    return (SAMPLES / name).read_text(encoding="utf-8")


class Browser:
    """Plays the page's part: keeps the token and applies effects."""

    def __init__(self, llm, name="009.eml", raw=None, **extra):
        self.llm, self.name, self.raw = llm, name, sample(name) if raw is None else raw
        self.context = {"tickets": [], "cases": [], "blocklist": [], **extra}
        self.events, self.effects, self.token, self.last = [], [], None, None
        self.status, self.reply = None, None

    def post(self, endpoint: str, passcode="test-passcode", **body) -> list[dict]:
        got: list[dict] = []
        self.status, self.reply = 200, None

        def reply(status, data):
            self.status, self.reply = status, data

        payload = {"name": self.name, "raw": self.raw, **self.context, **body}
        api._hits.clear()
        api.dispatch(endpoint, json.dumps(payload).encode(), passcode, "test", reply,
                     lambda: lambda event: got.append(json.loads(json.dumps(event))), self.llm)
        for event in got:
            self.token = event.get("token", self.token)
            if event.get("effect"):
                self.effects.append(event["effect"])
        self.events += got
        self.last = got[-1] if got else None
        return got

    def start(self, **body):
        return self.post("start", **body)

    def decide(self, decision, **body):
        return self.post("approve", **{"token": self.token, "decision": decision, **body})

    def finish(self, answers=None):
        """Answer every approval. `answers` maps an action to approve or deny."""
        for _ in range(12):
            if self.last["kind"] != "waiting":
                return self.last
            self.decide((answers or {}).get(self.pending["name"], "approve"))
        raise AssertionError("the run never finished")

    @property
    def pending(self):
        return self.kinds("approval")[-1]

    def kinds(self, kind):
        return [e for e in self.events if e["kind"] == kind]
