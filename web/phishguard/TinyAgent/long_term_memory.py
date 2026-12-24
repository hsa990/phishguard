"""long_term_memory.py: memory that survives the run (Module 4), web copy.

Every decided case is kept, and the ones similar to the email in hand are
retrieved. That is Retrieval-Augmented Generation applied to the agent's own
history rather than to a document collection.

The command-line version stores cases in a file and can use embeddings through
Ollama. Online there is no disk, so the cases live in the visitor's browser and
arrive with each request, and retrieval uses the word-overlap fallback.
"""

from __future__ import annotations

import json
import re

STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are",
    "was", "were", "be", "your", "you", "we", "our", "this", "that", "it",
    "from", "with", "at", "by", "has", "have", "will", "com", "net", "org",
}


def tokens(text: str) -> set[str]:
    """Words worth comparing: lowercased, 3+ characters, common words removed."""
    return {w for w in re.findall(r"[a-z0-9]{3,}", (text or "").lower()) if w not in STOPWORDS}


def overlap(a: str, b: str) -> float:
    """Jaccard similarity: shared words divided by total distinct words."""
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


class CaseMemory:
    """Decided cases, retrieved by similarity."""

    def __init__(self, cases: list[dict], top_k: int = 3, threshold: float = 0.25):
        self.cases = cases
        self.top_k = top_k
        self.threshold = threshold

    @staticmethod
    def _text(case: dict) -> str:
        """The searchable form of a case. Subject and indicators carry the pattern."""
        return f"{case['subject']} {case['domain']} {case['indicators']}"

    def recall(self, query: str) -> list[dict]:
        """The most similar past cases. A weak match is no match."""
        scored = [(overlap(query, self._text(c)), c) for c in self.cases]
        scored = sorted((s for s in scored if s[0] >= self.threshold), key=lambda s: s[0], reverse=True)
        return [dict(case, similarity=round(score, 2)) for score, case in scored[:self.top_k]]

    def domain_record(self, domain: str) -> dict:
        """Everything remembered about one sender domain. Exact match, not similarity."""
        seen = [c for c in self.cases if domain and c["domain"] == domain.lower()]
        if not seen:
            return {}
        verdicts: dict[str, int] = {}
        for case in seen:
            verdicts[case["verdict"]] = verdicts.get(case["verdict"], 0) + 1
        return {"times_seen": len(seen), "verdicts": verdicts}

    def describe(self, cases: list[dict]) -> str:
        """Format recalled cases for the model. Stored text is quoted, as it began in an email."""
        if not cases:
            return "No similar email has been triaged before."
        return "\n".join(
            f"- {c['decided_at'][:10]}, from {json.dumps(c['domain'] or 'unknown')}, subject "
            f"{json.dumps(c['subject'][:60], ensure_ascii=False)}: judged {c['verdict']} (similarity "
            f"{c['similarity']}). Indicators then: {json.dumps(c['indicators'][:160], ensure_ascii=False)}"
            for c in cases)
