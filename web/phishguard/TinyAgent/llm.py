"""llm.py: what the agent knows about a model (Module 2).

The command-line version talks to Ollama here. In the web copy this file only
holds the shared shape: a `Response`, and an `LLM` interface with one method.
The two implementations are in ../providers, so the agent code cannot tell
which model service answered.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Response:
    """One reply from the model, unpacked into the things we care about.

    content     the text it wrote. Empty when it only wanted to call a tool.
    reasoning   its thinking, when the provider returns it. Shown, never resent.
    tool_calls  every tool it asked for, in order, as
                {"id", "type": "function", "function": {"name", "arguments"}}
                where arguments is a JSON string. A provider may add its own
                keys, such as Gemini's thought_signature, and gets them back.
    metadata    model name and token counts.
    malformed   the provider said the model's tool call could not be read.
    """

    content: str = ""
    reasoning: str | None = None
    tool_calls: list[dict] = field(default_factory=list)
    metadata: dict = field(default_factory=dict)
    malformed: bool = False


class LLM:
    """One method: messages in, Response out. Raises ProviderError on failure."""

    provider = "none"
    model = "none"

    def generate(self, messages: list[dict], tools: list | None = None,
                 temperature: float | None = None, timeout: float = 90) -> Response:
        raise NotImplementedError
