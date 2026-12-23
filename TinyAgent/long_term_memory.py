"""long_term_memory.py: memory that survives the run (Module 4).

Short-term memory is the conversation. It disappears when the process ends.
Long-term memory is what a tier 1 analyst actually carries between shifts:
"we saw this campaign on Tuesday, same fake domain pattern, it was phishing".

This file stores every decided case on disk and retrieves the ones similar to
the email in hand, which is Retrieval-Augmented Generation applied to the
agent's own history rather than to a document collection.

Retrieval works in two ways:

EmbeddingModel  turns text into a vector with EmbeddingGemma through Ollama,
                and similarity is the cosine between two vectors.
Token overlap   a fallback when no embedding model is available, comparing the
                words two cases share.

The fallback matters: the project must run with only the one model pulled, so
retrieval degrades rather than breaking.
"""

from __future__ import annotations

import json
import math
import os
import re
import urllib.error
import urllib.request
from datetime import datetime

STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are",
    "was", "were", "be", "your", "you", "we", "our", "this", "that", "it",
    "from", "with", "at", "by", "has", "have", "will", "com", "net", "org",
}


class EmbeddingModel:
    """Turns text into a vector using an embedding model served by Ollama."""

    def __init__(self, model: str = "embeddinggemma",
                 base_url: str = "http://localhost:11434/v1"):
        self.model = model
        self.base_url = base_url
        self.available: bool | None = None   # decided on first use

    def embed(self, text: str) -> list[float] | None:
        """Return the vector, or None when the model is not available."""
        if self.available is False:
            return None

        request = urllib.request.Request(
            f"{self.base_url}/embeddings",
            data=json.dumps({"model": self.model, "input": text[:2000]}).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                data = json.loads(response.read())
            self.available = True
            return data["data"][0]["embedding"]
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, TimeoutError):
            # Model not pulled, or no server. Fall back to token overlap.
            self.available = False
            return None


def cosine(a: list[float], b: list[float]) -> float:
    """Cosine similarity between two vectors: 1.0 identical, 0.0 unrelated.

    An embedding places a piece of text as a point in high dimensional space,
    where texts with similar meaning sit close together. Cosine measures the
    ANGLE between two of those points, not the distance, so a long email and a
    short one about the same thing still score as similar.

        cos = (a . b) / (|a| * |b|)

    The dot product on top rewards dimensions where both vectors are large.
    Dividing by the two lengths cancels out magnitude, leaving only direction.
    """
    dot = sum(x * y for x, y in zip(a, b))          # a . b
    norm_a = math.sqrt(sum(x * x for x in a))       # |a|
    norm_b = math.sqrt(sum(x * x for x in b))       # |b|
    if not norm_a or not norm_b:                    # a zero vector has no direction
        return 0.0
    return dot / (norm_a * norm_b)


def tokens(text: str) -> set[str]:
    """Words worth comparing: lowercased, 3+ characters, common words removed.

    A set, not a list, because for similarity we care whether a word appears
    at all, not how many times. Stopwords are dropped because every email
    contains "the" and "your", so they tell us nothing about which emails match.
    """
    words = re.findall(r"[a-z0-9]{3,}", (text or "").lower())
    return {w for w in words if w not in STOPWORDS}


def overlap(a: str, b: str) -> float:
    """Jaccard similarity: shared words divided by total distinct words.

    The fallback used when no embedding model is available.

        J(A,B) = |A and B| / |A or B|

    Two emails sharing 8 words out of 20 distinct words score 0.4. It is cruder
    than embeddings because it matches only exact words, so "invoice" and "bill"
    look unrelated to it. For phishing campaigns that is usually enough, because
    the same campaign tends to reuse the same wording.
    """
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)              # intersection over union


class CaseMemory:
    """Decided cases, stored on disk and retrieved by similarity.

    One record per triaged email: the domain, the subject, the indicators
    found, the verdict reached and how confident it was. Writing happens when
    a ticket is opened, because that is the point the verdict is final.
    """

    def __init__(self, path: str, embedding_model: EmbeddingModel | None = None,
                 top_k: int = 3, threshold: float = 0.25):
        self.path = path
        self.embedding_model = embedding_model
        self.top_k = top_k
        self.threshold = threshold
        self.cases: list[dict] = []
        self.load()

    # -- storage -----------------------------------------------------------
    def load(self) -> None:
        if os.path.exists(self.path):
            try:
                with open(self.path, encoding="utf-8") as f:
                    self.cases = json.load(f)
            except (json.JSONDecodeError, OSError):
                self.cases = []

    def save(self) -> None:
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(self.cases, f, indent=1)

    # -- writing -----------------------------------------------------------
    @staticmethod
    def _text(case: dict) -> str:
        """The searchable form of a case. Subject and indicators carry the pattern."""
        return f"{case.get('subject', '')} {case.get('domain', '')} {case.get('indicators', '')}"

    def remember(self, domain: str, subject: str, indicators: str,
                 verdict: str, confidence: float = 0.0, email_file: str = "") -> str:
        """Store a decided case. Returns a short confirmation.

        One case is one atomic note: a single email, a single verdict, nothing
        else mixed in. That is the Zettelkasten idea from Figure 4-22, and it
        matters for retrieval, because a note covering three unrelated emails
        would match queries about all three and be useful for none.

        The embedding is computed once, here, and stored with the case. Doing
        it at write time means recall only has to embed the query, not re-embed
        the whole memory on every lookup.
        """
        case = {
            "domain": (domain or "").lower(),
            "subject": subject or "",
            "indicators": indicators or "",
            "verdict": verdict,
            "confidence": confidence,
            "email_file": email_file,
            "decided_at": datetime.now().isoformat(timespec="seconds"),
        }

        if self.embedding_model:
            vector = self.embedding_model.embed(self._text(case))
            if vector:
                case["embedding"] = vector

        self.cases.append(case)
        self.save()
        return f"Remembered {email_file or subject[:40]} as {verdict}. Memory holds {len(self.cases)} cases."

    # -- reading -----------------------------------------------------------
    def recall(self, query: str, top_k: int | None = None) -> list[dict]:
        """Return the most similar past cases, each with a similarity score.

        This is the retrieval half of RAG (Figure 4-15). Four steps:

        1. Turn the query into a vector, if an embedding model is available.
        2. Score every stored case against it.
        3. Drop anything below the threshold, so a weak match is no match.
           Without this the agent would always be handed its three least
           irrelevant cases, even when nothing genuinely resembles the email.
        4. Sort and keep the top k, because the context window is finite and
           only the closest cases are worth the tokens (Figure 4-31).
        """
        if not self.cases:
            return []

        top_k = top_k or self.top_k

        # One embedding call for the query, then compare it against the vectors
        # already stored with each case. None means we fall back to word overlap.
        query_vector = self.embedding_model.embed(query) if self.embedding_model else None

        scored = []
        for case in self.cases:
            if query_vector and case.get("embedding"):
                score = cosine(query_vector, case["embedding"])      # meaning based
            else:
                score = overlap(query, self._text(case))             # word based
            if score >= self.threshold:                              # weak match is no match
                scored.append((score, case))

        scored.sort(key=lambda pair: pair[0], reverse=True)          # closest first
        return [dict(case, similarity=round(score, 2)) for score, case in scored[:top_k]]

    def domain_record(self, domain: str) -> dict:
        """Everything remembered about one sender domain. Exact match, not similarity."""
        domain = (domain or "").lower()
        seen = [c for c in self.cases if c["domain"] == domain]
        if not seen:
            return {}
        verdicts: dict[str, int] = {}
        for case in seen:
            verdicts[case["verdict"]] = verdicts.get(case["verdict"], 0) + 1
        return {
            "domain": domain,
            "times_seen": len(seen),
            "verdicts": verdicts,
            "last_seen": max(c["decided_at"] for c in seen),
        }

    def stats(self) -> dict:
        verdicts: dict[str, int] = {}
        for case in self.cases:
            verdicts[case["verdict"]] = verdicts.get(case["verdict"], 0) + 1
        return {
            "cases": len(self.cases),
            "domains": len({c["domain"] for c in self.cases}),
            "verdicts": verdicts,
            "retrieval": "embeddings" if (self.embedding_model and self.embedding_model.available)
                         else "token overlap",
        }

    def describe(self, cases: list[dict]) -> str:
        """Format recalled cases for the model to read."""
        if not cases:
            return "No similar email has been triaged before."
        lines = []
        for case in cases:
            lines.append(
                f"- {case['decided_at'][:10]}, from {case['domain'] or 'unknown'}, "
                f"subject \"{case['subject'][:60]}\": judged {case['verdict']} "
                f"(similarity {case['similarity']}). Indicators then: {case['indicators'][:120]}"
            )
        return "\n".join(lines)
