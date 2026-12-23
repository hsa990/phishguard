"""llm.py: the only file that talks to the model (Module 2).

Everything else in the project works with a `Response` object and never sees
HTTP or JSON. That is the point of the wrapper: changing model, or moving from
a local Ollama server to a cloud API, means changing the strings in __init__
and nothing else.

One call does three things:

    build    assemble the request body, including tool schemas and the
             reasoning setting
    send     one HTTP POST to the OpenAI compatible /chat/completions endpoint
    unpack   pull the reply apart into four fields the rest of the code uses

Standard library only. urllib, not requests, so the project has no dependencies.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass


@dataclass
class Response:
    """One reply from the model, unpacked into the four things we care about.

    content    the text it wrote. Empty when it only wanted to call a tool.
    reasoning  its thinking, when reasoning is switched on. Kept for the log.
    tool_call  which tool it wants and with what arguments, or None.
    metadata   model name and token counts, which is how the cost of extra
               reasoning samples is measured.

    A dataclass rather than a raw dict so a typo like response.contnet fails
    loudly instead of silently returning None.
    """

    content: str = ""
    reasoning: str | None = None
    tool_call: dict | None = None
    metadata: dict | None = None


class LLM:
    def __init__(
        self,
        model: str,
        base_url: str = "http://localhost:11434/v1",
        api_key: str = "no_key",
        think: bool = False,
        temperature: float | None = None,
    ):
        """Initialize the LLM with the given model."""
        self.model = model
        self.base_url = base_url
        self.api_key = api_key
        self.think = think
        self.temperature = temperature

    def generate(self, messages: list[dict], tools: list | None = None) -> Response:
        """Generate a response from the LLM given a list of messages."""
        # The whole conversation is sent every time. The model keeps nothing
        # between calls, which is why memory.py exists at all.
        body = {
            "model": self.model,
            "messages": messages,
        }

        # Tools and Reasoning
        if tools:
            body["tools"] = tools
        if not self.think:
            body["reasoning_effort"] = "none"
        else:
            body["reasoning_effort"] = "medium"
        if self.temperature is not None:
            body["temperature"] = self.temperature

        request = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(body).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
        )
        try:
            with urllib.request.urlopen(request) as response:
                data = json.loads(response.read())
        except urllib.error.HTTPError as e:
            # Show the server's real message (e.g. model not found)
            detail = e.read().decode(errors="ignore")
            raise RuntimeError(
                f"Ollama returned HTTP {e.code} for model '{self.model}': {detail}"
            ) from None
        except urllib.error.URLError:
            raise RuntimeError(
                "Cannot reach Ollama at " + self.base_url + ". Is the Ollama app open?"
            ) from None

        message = data["choices"][0]["message"]
        tool_calls = message.get("tool_calls")
        tool_call = tool_calls[0] if tool_calls else None
        usage = data.get("usage", {})
        metadata = {
            "model": data.get("model", self.model),
            "prompt_tokens": usage.get("prompt_tokens", 0),
            "completion_tokens": usage.get("completion_tokens", 0),
        }

        return Response(
            content=message.get("content") or "",
            reasoning=message.get("reasoning") or message.get("reasoning_content"),
            tool_call=tool_call,
            metadata=metadata,
        )
