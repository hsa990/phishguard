"""memory.py: short-term memory (Module 4), web copy.

The LLM is stateless, so whatever the agent should "remember" is sent again in
the messages list. In the web version that list also has to survive between
requests, so it can be restored from the signed state.

A web run is ONE email, about 25 messages, so it uses the plain `Memory` that
keeps everything. TriageMemory, which folds finished emails into one line, is
what makes a whole-queue run affordable in the command-line version. It stays
here for the explanation page and tests, with one fix: an email only counts as
finished when its ticket really opened, not when a ticket was asked for.
"""

from __future__ import annotations

import copy
import re


class Memory:
    """Keeps every message."""

    def __init__(self):
        self.messages: list[dict] = []

    def _message(self, role: str, content: str, tool_calls: list | None, extra: dict) -> dict:
        message = {"role": role, "content": content or ""}
        if tool_calls:
            message["tool_calls"] = copy.deepcopy(tool_calls)
        message.update({k: v for k, v in extra.items() if v is not None})
        return message

    def add(self, role: str, content: str, tool_calls: list | None = None, **extra) -> None:
        self.messages.append(self._message(role, content, tool_calls, extra))

    def restore(self, messages: list[dict]) -> None:
        self.messages = copy.deepcopy(messages)

    def get_messages(self) -> list[dict]:
        return self.messages


class TrimmingMemory(Memory):
    """Keeps the system prompt plus the most recent messages."""

    def __init__(self, keep: int = 12):
        super().__init__()
        self.keep = keep

    def get_messages(self) -> list[dict]:
        system = [m for m in self.messages if m["role"] == "system"]
        turns = [m for m in self.messages if m["role"] != "system"]
        return system + turns[-self.keep:]


class TriageMemory(Memory):
    """Full detail on the current email, one line per finished one.

        [ system prompt ]   who the agent is and how to work. Always kept.
        [ summary block ]   one line per finished email. Cheap history.
        [ working messages ]  everything about the email in hand.

    Instructions sit at the top and live work at the bottom, because models
    attend worst to the middle of their context.
    """

    def __init__(self):
        super().__init__()
        self.summaries: list[str] = []
        self._system: list[dict] = []
        self._working: list[dict] = []

    def add(self, role: str, content: str, tool_calls: list | None = None, **extra) -> None:
        message = self._message(role, content, tool_calls, extra)
        (self._system if role == "system" else self._working).append(message)
        opened = role == "tool" and extra.get("name") == "open_ticket" and re.match(r"TKT-\S+ opened", content or "")
        if opened:
            verdict = re.search(r"Verdict (\w+)", content)
            self.summaries.append(f"- {content.split(' ', 1)[0]}: {verdict.group(1) if verdict else 'handled'}")
            self._working = []
        history = [{"role": "user", "content": "Earlier in this shift:\n" + "\n".join(self.summaries)}] \
            if self.summaries else []
        self.messages = self._system + history + self._working
