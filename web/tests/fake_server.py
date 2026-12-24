"""The local server with the scripted model, to try the page without a key.

    python tests/fake_server.py            every email is voted Phishing
    python tests/fake_server.py --split    votes disagree, so the senior analyst is called
    python tests/fake_server.py --fail     the model fails once, midway

The passcode is test-passcode. Set PORT to use another port.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(DEMO_PASSCODE="test-passcode", STATE_SECRET="only-for-tests-" * 4)

from dev_server import serve  # noqa: E402
from phishguard import api  # noqa: E402
from phishguard.errors import ProviderError  # noqa: E402
from tests.fake_model import COT, FakeLLM  # noqa: E402

SPLIT, FAIL = "--split" in sys.argv, "--fail" in sys.argv
ORDER = ["Suspicious", "Legitimate", "Phishing"] + ["Phishing"] * 5
state = {"failed": False, "reasoned": 0}


class PageLLM(FakeLLM):
    """A new object serves each request, so what must last sits in `state`."""

    def generate(self, messages, *args, **kwargs):
        self.votes, self.reflection = ["Phishing"], "Suspicious" if SPLIT else "Phishing"
        if SPLIT and messages[0]["content"].startswith(COT) and "disagreed" not in messages[-1]["content"]:
            self.votes = [ORDER[state["reasoned"] % len(ORDER)]]
            state["reasoned"] += 1
        if FAIL and not state["failed"] and any(m.get("name") == "check_identity" for m in messages):
            state["failed"] = True
            raise ProviderError("overloaded")
        return super().generate(messages, *args, **kwargs)


api.get_provider = lambda: PageLLM(delay=float(os.environ.get("FAKE_DELAY", "0.7")))
serve(int(os.environ.get("PORT", "8000")))
