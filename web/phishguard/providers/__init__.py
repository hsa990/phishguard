"""One interface, two model services. Chosen by LLM_PROVIDER, never by the browser."""

from __future__ import annotations

import os

from ..errors import ProviderError
from ..TinyAgent.llm import LLM
from .gemini import GeminiLLM
from .ollama import OllamaLLM


def get_provider(env: dict | None = None) -> LLM:
    env = os.environ if env is None else env
    provider = (env.get("LLM_PROVIDER") or "gemini").strip().lower()
    model = (env.get("LLM_MODEL") or "").strip()
    if provider == "gemini":
        key = (env.get("GEMINI_API_KEY") or "").strip()
        if not key:
            raise ProviderError("not_configured")
        return GeminiLLM(key, model or "gemma-4-26b-a4b-it", (env.get("LLM_THINKING") or "high").strip().lower())
    if provider == "ollama":
        return OllamaLLM(model or "gemma4:e4b", (env.get("OLLAMA_URL") or "http://localhost:11434").rstrip("/"))
    raise ProviderError("not_configured")
