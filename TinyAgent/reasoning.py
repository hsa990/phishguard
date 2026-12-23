"""reasoning.py: the reasoning layer (Module 3).

Three ideas from the module are implemented here:

1. Chain-of-Thought
   The model is asked to reason step by step before giving a verdict,
   instead of answering straight away.

2. Self-consistency (search against verifiers)
   The same question is sampled several times at a higher temperature,
   and the most frequent verdict wins. This is test-time compute: more
   samples cost more, and usually give a steadier answer.

3. A verifier plus reflection
   A deterministic Python verifier checks the voted verdict against the
   indicators the tools actually found. If it disagrees, the model is
   asked to reconsider once, with the verifier's objection in front of it.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field

from .llm import LLM

VERDICTS = ["Phishing", "Suspicious", "Legitimate"]
SEVERITY = {"Phishing": "High", "Suspicious": "Medium", "Legitimate": "Low"}

COT_PROMPT = """You are a tier 1 security analyst deciding whether a reported email is malicious.

Think step by step before you answer:
1. Sender: is the domain trusted, unknown, or an imitation of a trusted one?
2. Links and attachments: is the real destination hidden, or the file type risky?
3. Wording: is there urgency, a threat, or a request for credentials or payment?
4. Weigh the indicators together. One weak signal is not enough, several together are.

VERDICTS
Phishing: clear malicious intent, for example an imitated domain, a hidden link, or a request for credentials.
Suspicious: some indicators but not conclusive, for example an unknown sender with an urgent tone.
Legitimate: a known sender and no indicators.

Judge only the indicators given to you. Do not invent evidence.

End your answer with one JSON object on the last line and nothing after it:
{"verdict": "<Phishing|Suspicious|Legitimate>", "severity": "<High|Medium|Low>", "indicators": "<the signs you relied on, separated by semicolons>", "reasoning": "<one sentence>"}
"""

REFLECTION_PROMPT = """A check on your answer disagreed with it.

Your answer: {verdict}
The objection: {objection}

Look at the evidence again. If the objection is right, correct your verdict. If your original
answer still holds, keep it and say why. End with the same JSON object on the last line.
"""


@dataclass
class Decision:
    """The outcome of one reasoning run."""

    verdict: str = "Suspicious"
    severity: str = "Medium"
    indicators: str = ""
    reasoning: str = ""
    confidence: float = 0.0        # share of samples that agreed
    votes: dict = field(default_factory=dict)
    verifier_note: str = ""
    reflected: bool = False
    samples: int = 0
    tokens: int = 0


def parse_decision(text: str) -> dict | None:
    """Pull the last valid JSON object out of a reasoning trace."""
    if not text:
        return None
    text = text.replace("```json", "").replace("```", "")
    decoder, found = json.JSONDecoder(), None
    for i, ch in enumerate(text):
        if ch == "{":
            try:
                obj, _ = decoder.raw_decode(text[i:])
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict) and "verdict" in obj:
                found = obj
    if not found:
        return None
    verdict = next((v for v in VERDICTS if v.lower() == str(found.get("verdict", "")).lower().strip()), None)
    if not verdict:
        return None
    found["verdict"] = verdict
    found["severity"] = SEVERITY[verdict]
    return found


class Verifier:
    """An outcome reward model, written as rules instead of a trained model.

    It never sees the model's reasoning, only the indicators the tools
    returned and the verdict that came out. It returns a score between
    0 and 1 and an objection when the two do not match.
    """

    # Each list grew as the project gained tools, which is the honest limitation
    # of a rule based verifier: it can only check what it has been taught about.
    #
    #   Assignment 3  link and domain indicators
    #   Assignment 4  "previously confirmed phishing", from long-term memory
    #   Assignment 5  identity and request indicators, from check_identity
    STRONG = ["lookalike", "resembles the trusted domain", "blocklist", "raw ip",
              "risky attachment", "embedded username", "credentials",
              "previously confirmed phishing",
              # Module 5: business email compromise carries no link at all, so
              # the attack has to be recognised by who is asking and for what.
              "free mail account", "reply-to points to", "asks for:",
              "request for secrecy"]
    WEAK = ["shortened link", "unencrypted http", "urgency", "unknown sender",
            "unusual domain structure", "digits inside the domain",
            "time pressure"]
    SAFE = ["allowlist", "no link, attachment or wording indicators", "low risk",
            "no identity or request indicators"]

    def check(self, verdict: str, evidence: str) -> tuple[float, str]:
        text = (evidence or "").lower()
        strong = sum(1 for k in self.STRONG if k.lower() in text)
        weak = sum(1 for k in self.WEAK if k.lower() in text)
        safe = sum(1 for k in self.SAFE if k.lower() in text)

        if strong >= 1 or weak >= 3:
            expected = "Phishing"
        elif weak >= 1:
            expected = "Suspicious"
        elif safe >= 1:
            expected = "Legitimate"
        else:
            expected = "Suspicious"

        if verdict == expected:
            return 1.0, ""

        order = {"Legitimate": 0, "Suspicious": 1, "Phishing": 2}
        distance = abs(order[verdict] - order[expected])
        objection = (
            f"The evidence shows {strong} strong and {weak} weak indicators, which points to "
            f"{expected}, but the verdict given was {verdict}."
        )
        return (0.5 if distance == 1 else 0.0), objection


class ReasoningEngine:
    """Chain-of-Thought, self-consistency voting, verification and one reflection."""

    def __init__(self, llm: LLM, samples: int = 3, temperature: float = 0.7,
                 reflect: bool = True, log_path: str | None = None):
        self.llm = llm
        self.samples = max(1, samples)
        self.temperature = temperature
        self.reflect = reflect
        self.verifier = Verifier()
        self.log_path = log_path
        self.traces: list[dict] = []

    def _sample(self, question: str, temperature: float) -> tuple[dict | None, str, int]:
        self.llm.temperature = temperature
        response = self.llm.generate([
            {"role": "system", "content": COT_PROMPT},
            {"role": "user", "content": question},
        ])
        text = (response.reasoning or "") + "\n" + (response.content or "")
        tokens = (response.metadata or {}).get("completion_tokens", 0)
        return parse_decision(response.content or ""), text.strip(), tokens

    def decide(self, question: str) -> Decision:
        """Run the full reasoning pipeline on one email's evidence."""
        results, traces, tokens = [], [], 0

        # 1 and 2: Chain-of-Thought, sampled several times for self-consistency
        for i in range(self.samples):
            # the first sample is greedy, the rest are varied so the vote means something
            temperature = 0.0 if i == 0 or self.samples == 1 else self.temperature
            parsed, trace, used = self._sample(question, temperature)
            tokens += used
            traces.append({"sample": i + 1, "temperature": temperature,
                           "verdict": parsed["verdict"] if parsed else None, "trace": trace})
            if parsed:
                results.append(parsed)

        if not results:
            decision = Decision(verdict="Suspicious", indicators="the model gave no usable answer",
                                reasoning="Could not read a verdict, defaulting to Suspicious for human review.",
                                samples=self.samples, tokens=tokens)
            self._log(question, decision, traces)
            return decision

        votes = Counter(r["verdict"] for r in results)
        # On a tie, take the more severe verdict. In triage a missed phishing email
        # costs more than an email quarantined by mistake, which a person can undo.
        severity_rank = {"Legitimate": 0, "Suspicious": 1, "Phishing": 2}
        winner, count = max(votes.items(), key=lambda kv: (kv[1], severity_rank[kv[0]]))
        best = next(r for r in results if r["verdict"] == winner)

        decision = Decision(
            verdict=winner,
            severity=SEVERITY[winner],
            indicators=str(best.get("indicators", "")),
            reasoning=str(best.get("reasoning", "")),
            confidence=round(count / len(results), 2),
            votes=dict(votes),
            samples=self.samples,
            tokens=tokens,
        )

        # 3: verify the voted answer against the evidence, and reflect once if it fails
        score, objection = self.verifier.check(decision.verdict, question)
        decision.verifier_note = objection or "verifier agrees"

        if objection and self.reflect:
            parsed, trace, used = self._sample(
                question + "\n\n" + REFLECTION_PROMPT.format(verdict=decision.verdict, objection=objection),
                0.0,
            )
            tokens += used
            traces.append({"sample": "reflection", "temperature": 0.0,
                           "verdict": parsed["verdict"] if parsed else None, "trace": trace})
            decision.reflected = True
            decision.tokens = tokens
            if parsed:
                changed = parsed["verdict"] != decision.verdict
                decision.verdict = parsed["verdict"]
                decision.severity = SEVERITY[parsed["verdict"]]
                decision.indicators = str(parsed.get("indicators", decision.indicators))
                decision.reasoning = str(parsed.get("reasoning", decision.reasoning))
                decision.verifier_note = objection + (
                    " Verdict changed after reflection." if changed else " Verdict kept after reflection."
                )

        self._log(question, decision, traces)
        return decision

    def _log(self, question: str, decision: Decision, traces: list[dict]) -> None:
        entry = {"question": question, "decision": decision.__dict__, "traces": traces}
        self.traces.append(entry)
        if not self.log_path:
            return
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write("=" * 70 + "\n")
            f.write(question.strip() + "\n")
            for t in traces:
                f.write(f"\n-- sample {t['sample']} (temperature {t['temperature']}) -> {t['verdict']}\n")
                f.write(re.sub(r"\n{3,}", "\n\n", t["trace"])[:1500] + "\n")
            f.write(f"\nVOTES {decision.votes}  CONFIDENCE {decision.confidence}\n")
            f.write(f"VERIFIER {decision.verifier_note}\n")
            f.write(f"FINAL {decision.verdict} ({decision.severity})\n\n")
