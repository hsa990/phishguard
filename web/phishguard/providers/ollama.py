"""A local model through Ollama's OpenAI-compatible endpoint, as in the command-line version."""

from __future__ import annotations

from ..errors import ProviderError
from ..TinyAgent.llm import LLM, Response
from .http import post_json


def to_messages(messages: list[dict]) -> list[dict]:
    out = []
    for m in messages:
        item = {"role": m["role"], "content": m["content"]}
        if m["role"] == "tool":
            item["tool_call_id"] = m["tool_call_id"]
        if m.get("tool_calls"):
            item["tool_calls"] = [{"id": c["id"], "type": "function", "function": dict(c["function"])}
                                  for c in m["tool_calls"]]
        out.append(item)
    return out


def from_reply(reply: dict, call_number: int = 0) -> Response:
    choices = reply.get("choices") or []
    if not choices:
        raise ProviderError("bad_response")
    message = choices[0].get("message") or {}
    calls = [{"id": c.get("id") or f"local-{call_number}-{i}", "type": "function",
              "function": {"name": c["function"]["name"], "arguments": c["function"].get("arguments") or "{}"}}
             for i, c in enumerate(message.get("tool_calls") or [])]
    usage = reply.get("usage") or {}
    return Response(
        content=(message.get("content") or "").strip(),
        reasoning=message.get("reasoning") or message.get("reasoning_content") or None,
        tool_calls=calls,
        metadata={"model": reply.get("model", ""), "prompt_tokens": usage.get("prompt_tokens", 0),
                  "completion_tokens": usage.get("completion_tokens", 0)})


class OllamaLLM(LLM):
    provider = "ollama"

    def __init__(self, model: str, base_url: str):
        self.model, self.base_url = model, base_url

    def generate(self, messages, tools=None, temperature=None, timeout=90) -> Response:
        payload: dict = {"model": self.model, "messages": to_messages(messages), "stream": False}
        if tools:
            payload["tools"] = tools
        if temperature is not None:
            payload["temperature"] = temperature
        return from_reply(post_json(f"{self.base_url}/v1/chat/completions", payload, {}, timeout), len(messages))
