"""Gemma through the Gemini API (generateContent).

Everything Google-shaped stays in this file:

    our message                     Google's content
    system                          systemInstruction
    user                            role user,  text part
    assistant with tool_calls       role model, functionCall parts
    tool                            role user,  functionResponse part

Replies to several calls made in one turn go back together in one content.
A thoughtSignature that came with a call is returned with it, unchanged.
"""

from __future__ import annotations

import json
import re

from ..errors import ProviderError
from ..TinyAgent.llm import LLM, Response
from .http import post_json

BASE = "https://generativelanguage.googleapis.com/v1beta/models/"


def to_declarations(tools: list[dict]) -> list[dict]:
    declarations = []
    for tool in tools:
        f = tool["function"]
        declaration = {"name": f["name"], "description": f["description"]}
        if f["parameters"]["properties"]:             # Google rejects an empty OBJECT
            declaration["parameters"] = {
                "type": "OBJECT",
                "properties": {k: {"type": v["type"].upper()} for k, v in f["parameters"]["properties"].items()},
                "required": f["parameters"]["required"],
            }
        declarations.append(declaration)
    return declarations


def _arguments(raw) -> dict:
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except json.JSONDecodeError:
        value = {}
    return value if isinstance(value, dict) else {}


def to_contents(messages: list[dict]) -> tuple[str, list[dict]]:
    system, contents = [], []
    for m in messages:
        if m["role"] == "system":
            system.append(m["content"])
            continue
        parts = []
        if m["role"] == "tool":
            role = "user"
            response = {"name": m["name"], "response": {"result": m["content"]}}
            if not m["tool_call_id"].startswith("local-"):
                response["id"] = m["tool_call_id"]
            parts.append({"functionResponse": response})
        else:
            role = "model" if m["role"] == "assistant" else "user"
            if m["content"].strip():
                parts.append({"text": m["content"]})
            for call in m.get("tool_calls") or []:
                function = {"name": call["function"]["name"], "args": _arguments(call["function"]["arguments"])}
                if not call["id"].startswith("local-"):
                    function["id"] = call["id"]
                part = {"functionCall": function}
                if call.get("thought_signature"):
                    part["thoughtSignature"] = call["thought_signature"]
                parts.append(part)
        if not parts:
            continue
        if contents and contents[-1]["role"] == role:
            contents[-1]["parts"].extend(parts)
        else:
            contents.append({"role": role, "parts": parts})
    return "\n".join(system), contents


def from_reply(reply: dict, call_number: int = 0) -> Response:
    if (reply.get("promptFeedback") or {}).get("blockReason"):
        raise ProviderError("blocked")
    candidates = reply.get("candidates") or []
    if not candidates:
        raise ProviderError("bad_response")
    finish = candidates[0].get("finishReason", "")
    if finish in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"):
        raise ProviderError("blocked")
    text, thoughts, calls = [], [], []
    for part in (candidates[0].get("content") or {}).get("parts") or []:
        if "functionCall" in part:
            f = part["functionCall"]
            call = {"id": f.get("id") or f"local-{call_number}-{len(calls)}", "type": "function",
                    "function": {"name": str(f.get("name", "")), "arguments": json.dumps(f.get("args") or {})}}
            if part.get("thoughtSignature"):
                call["thought_signature"] = part["thoughtSignature"]
            calls.append(call)
        elif part.get("text"):
            (thoughts if part.get("thought") else text).append(part["text"])
    usage = reply.get("usageMetadata") or {}
    return Response(
        content="".join(text).strip(), reasoning="".join(thoughts).strip() or None, tool_calls=calls,
        metadata={"model": reply.get("modelVersion", ""), "prompt_tokens": usage.get("promptTokenCount", 0),
                  "completion_tokens": (usage.get("candidatesTokenCount") or 0) + (usage.get("thoughtsTokenCount") or 0)},
        malformed=finish in ("MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL"),
    )


class GeminiLLM(LLM):
    provider = "gemini"

    def __init__(self, api_key: str, model: str, thinking: str = "high"):
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", model):
            raise ProviderError("bad_model")
        self._key = api_key
        self.model = model
        self.thinking = thinking
        self._calls = 0

    def payload(self, messages: list[dict], tools: list | None, temperature: float | None) -> dict:
        system, contents = to_contents(messages)
        config: dict = {"maxOutputTokens": 8192}
        if temperature is not None:
            config["temperature"] = temperature
        if self.thinking in ("high", "minimal"):
            config["thinkingConfig"] = {"thinkingLevel": self.thinking, "includeThoughts": self.thinking == "high"}
        payload: dict = {"contents": contents, "generationConfig": config}
        if system:
            payload["systemInstruction"] = {"parts": [{"text": system}]}
        if tools:
            payload["tools"] = [{"functionDeclarations": to_declarations(tools)}]
        return payload

    def generate(self, messages, tools=None, temperature=None, timeout=90) -> Response:
        reply = post_json(f"{BASE}{self.model}:generateContent", self.payload(messages, tools, temperature),
                          {"x-goog-api-key": self._key}, timeout)
        self._calls += 1
        return from_reply(reply, len(messages))
