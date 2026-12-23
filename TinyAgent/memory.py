"""memory.py: short-term memory (Module 4).

The LLM is stateless. Every call starts from nothing, so whatever the agent
should "remember" has to be sent again in the messages list. That is all
memory is: a list of messages that gets resent.

Three classes, in the order the course builds them:

Memory              keeps everything. Simple, but the context grows without limit.
TrimmingMemory      keeps the system prompt plus the last N messages.
SummarizationMemory compresses older turns into a running summary with the LLM.

TriageMemory is the one PhishGuard actually uses. It is a trimming memory that
understands the shape of this task: while an email is being worked on, every
step stays; once the email is finished, those steps collapse into a one line
summary. Working detail is kept where it is needed and dropped where it is not.
"""

from __future__ import annotations

import re


class Memory:
    """Simple memory module to store conversation history."""

    def __init__(self):
        self.messages = []

    def add(self, role: str, content: str, tool_call: dict | None = None, **kwargs) -> None:
        """Add a message to memory."""
        message = {"role": role, "content": content or ""}

        if tool_call:
            message["tool_calls"] = [tool_call]

        self.messages.append(message)

    def get_messages(self) -> list[dict]:
        """Get all messages."""
        return self.messages

    def stats(self) -> dict:
        """Rough size of what is being sent to the model."""
        characters = sum(len(m.get("content") or "") for m in self.messages)
        return {
            "messages": len(self.messages),
            "characters": characters,
            "approx_tokens": characters // 4,
        }


class TrimmingMemory(Memory):
    """Keeps the system prompt plus the most recent messages.

    The cheapest way to bound the context. The cost is that anything older
    than the window is gone, including a decision made earlier in the run.
    """

    def __init__(self, keep: int = 12):
        super().__init__()
        self.keep = keep

    def add(self, role: str, content: str, **kwargs) -> None:
        super().add(role, content, **kwargs)
        system = [m for m in self.messages if m["role"] == "system"]
        turns = [m for m in self.messages if m["role"] != "system"]
        self.messages = system + turns[-self.keep:]


class SummarizationMemory(Memory):
    """Compresses past turns into a running summary using the LLM.

    Keeps more of the meaning than trimming does, but every compression is
    another model call, and whatever the summary leaves out is lost.
    """

    def __init__(self, llm):
        super().__init__()
        self.llm = llm

    def add(self, role: str, content: str, **kwargs) -> None:
        super().add(role, content, **kwargs)

        if role != "assistant":
            return

        summary, conversation = "", ""
        for message in self.messages:
            if message["role"] == "system":
                summary = message["content"]
            else:
                conversation += f"{message['role']}: {message['content']}\n"

        prompt = (
            "Update the summary with the new conversation.\n\n"
            f"Summary: {summary}\n\nConversation:\n{conversation}\n"
            "Output the updated summary only."
        )
        response = self.llm.generate([{"role": "user", "content": prompt}])
        self.messages = [{"role": "system", "content": response.content}]


class TriageMemory(Memory):
    """Working memory for triage: full detail on the current email, one line per finished one.

    Triaging one email takes roughly eight messages. Over a queue of twenty
    emails that is 160 messages resent on every call, most of them about work
    already finished. This class keeps the system prompt, a short summary line
    for each completed email, and the full working context for the email in
    hand.

    The boundary between emails is detected from the tools themselves: opening
    a ticket means that email is decided, so what came before it can be folded
    into a summary.
    """

    CLOSING_TOOLS = ("open_ticket",)

    def __init__(self, keep: int = 14):
        super().__init__()
        self.keep = keep           # messages kept for the email in hand
        self.summaries: list[str] = []
        self._working: list[dict] = []
        self._system: list[dict] = []
        self.compressions = 0

    # -- internals ---------------------------------------------------------
    def _rebuild(self) -> None:
        """Assemble what actually gets sent to the model, in three layers.

            [ system prompt ]   who the agent is and how to work. Always kept.
            [ summary block ]   one line per finished email. Cheap history.
            [ working window ]  the last `keep` messages about the email in hand.

        Order matters. The model attends most reliably to the start and the end
        of its context and least to the middle, the "lost in the middle" effect
        in Figure 4-37. So the instructions sit at the top, the live work sits
        at the bottom, and the compressed history goes in the middle where
        weaker attention costs least.
        """
        summary_block = []
        if self.summaries:
            summary_block = [{
                "role": "user",
                "content": "Earlier in this shift:\n" + "\n".join(self.summaries),
            }]
        self.messages = self._system + summary_block + self._working[-self.keep:]

    @staticmethod
    def _tool_name(message: dict) -> str | None:
        calls = message.get("tool_calls")
        if not calls:
            return None
        call = calls[0]
        return call.get("function", {}).get("name") or call.get("tool")

    def _summarize_working(self) -> str:
        """One line describing the email just finished, built from the messages themselves."""
        tools, verdict, email = [], "", ""
        for message in self._working:
            name = self._tool_name(message)
            if name:
                tools.append(name)
            text = message.get("content") or ""
            if "Verdict " in text and not verdict:
                # "Verdict Phishing, severity High." -> "Phishing"
                after = text.split("Verdict ", 1)[1]
                verdict = re.split(r"[,.\s]", after.strip(), maxsplit=1)[0]
            if ".eml" in text and not email:
                for word in text.replace(",", " ").replace("'", " ").split():
                    if word.endswith(".eml"):
                        email = word
                        break
        actions = [t for t in tools if t in
                   ("quarantine_email", "clear_email", "open_ticket", "draft_user_warning", "block_sender")]
        return (f"- {email or 'an email'}: {verdict or 'handled'}"
                f" ({', '.join(dict.fromkeys(actions)) or 'no actions'})")

    # -- public API --------------------------------------------------------
    def add(self, role: str, content: str, tool_call: dict | None = None, **kwargs) -> None:
        message = {"role": role, "content": content or ""}
        if tool_call:
            message["tool_calls"] = [tool_call]

        if role == "system":
            self._system.append(message)
            self._rebuild()
            return

        self._working.append(message)

        # Deciding when an email is "done" is the whole trick of this class.
        # open_ticket is the signal: the verdict is final at that point, so
        # every message about this email can be replaced by one summary line.
        #
        # The close is deferred by one message so the tool's own result
        # ("TKT-001 opened...") is still in the working set when the summary is
        # built, otherwise the verdict would be lost before it is read.
        if self._tool_name(message) in self.CLOSING_TOOLS:
            self._pending_close = True
        elif getattr(self, "_pending_close", False) and role in ("tool", "user"):
            self.summaries.append(self._summarize_working())
            self._working = []            # drop the detail, keep the summary
            self._pending_close = False
            self.compressions += 1

        self._rebuild()

    def stats(self) -> dict:
        base = super().stats()
        base.update({
            "emails_summarised": len(self.summaries),
            "working_messages": len(self._working),
            "compressions": self.compressions,
        })
        return base
