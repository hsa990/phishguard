"""A scripted stand-in for the model, for tests only.

It follows the steps a cooperative model would, so the runner, the approvals
and the page can be tested without a key. Its output is never used for the
recorded run, which comes from a real one.
"""

from __future__ import annotations

import json
import re
import time

from phishguard.TinyAgent.llm import LLM, Response

SENIOR = "You are a senior security analyst"
COT = "You are a tier 1 security analyst deciding"


def answer(verdict: str) -> str:
    return "I weighed the indicators.\n" + json.dumps(
        {"verdict": verdict, "severity": "High", "indicators": "scripted; test", "reasoning": "Scripted answer."})


class FakeLLM(LLM):
    provider, model = "test", "scripted-test-model"

    def __init__(self, votes=("Phishing",) * 3, senior_votes=("Phishing",) * 5, reflection="Phishing",
                 script=None, fail_at=None, error=None, delay=0.0, skill="bec_playbook",
                 forgets_block=0):
        self.votes, self.senior_votes, self.reflection = list(votes), list(senior_votes), reflection
        self.script, self.fail_at, self.error, self.delay, self.skill = script, fail_at, error, delay, skill
        self.calls, self.seen, self._n, self.forgets_block = 0, [], 0, forgets_block

    def generate(self, messages, tools=None, temperature=None, timeout=90) -> Response:
        self.calls += 1
        time.sleep(self.delay)
        self.seen.append(json.loads(json.dumps(messages)))
        if self.fail_at == self.calls:
            raise self.error
        system = messages[0]["content"]
        if system.startswith(COT):
            if "A check on your answer disagreed" in messages[-1]["content"]:
                return Response(content=answer(self.reflection), metadata={"completion_tokens": 40})
            pool = self.votes or self.senior_votes
            verdict = pool.pop(0)
            return Response(content=answer(verdict) if verdict else "no json here", metadata={"completion_tokens": 40})
        if self.script is not None:
            return self.script.pop(0) if self.script else Response(content="Done.")
        return self._agent(messages, senior=system.startswith(SENIOR))

    def call(self, name: str, **args) -> Response:
        self._n += 1
        return Response(content=f"Next I need {name}.", tool_calls=[
            {"id": f"call-{self.calls}-{self._n}", "type": "function",
             "function": {"name": name, "arguments": json.dumps(args)}}])

    def _agent(self, messages, senior: bool) -> Response:
        task = messages[1]["content"]
        email = next(w.strip(".") for w in task.split() if ".eml" in w)
        done = {m["name"]: m["content"] for m in messages if m["role"] == "tool"}
        for name in ("read_email", "check_sender", "check_links", "check_identity"):
            if name not in done:
                return self.call(name, email_file=email)
        if self.skill and self.skill not in done:
            return self.call(self.skill)
        if "recall_similar_cases" not in done:
            return self.call("recall_similar_cases", email_file=email)
        if "decide_verdict" not in done:
            return self.call("decide_verdict", email_file=email)
        decided = done["decide_verdict"]
        if senior:
            return Response(content="I agree this needs action. The strongest sign is the request itself.")
        if "Call escalate_to_senior" in decided and "escalate_to_senior" not in done:
            return self.call("escalate_to_senior", email_file=email, reason="The samples disagreed")
        decided = done.get("escalate_to_senior", decided)
        verdict = next((v for v in ("Phishing", "Suspicious", "Legitimate") if f"erdict {v}" in decided
                        or f"verdict: {v}" in decided), None)
        if not verdict:
            return Response(content="No verdict was reached, so a person needs to look at this email.")
        move = "clear_email" if verdict == "Legitimate" else "quarantine_email"
        if move not in done:
            return self.call(move, email_file=email, reason="Scripted reason")
        if "open_ticket" not in done:
            severity = {"Phishing": "High", "Suspicious": "Medium", "Legitimate": "Low"}[verdict]
            return self.call("open_ticket", email_file=email, verdict=verdict, severity=severity,
                             indicators="scripted; test")
        if verdict != "Legitimate" and "opened" in done["open_ticket"] and "draft_user_warning" not in done:
            to = json.loads(task.split("To address is ", 1)[1].split(". ")[0].rstrip("."))
            return self.call("draft_user_warning", ticket_id="TKT-1", recipient=to)
        if "asks you to block" in task and verdict == "Phishing" and "block_sender" not in done:
            if self.forgets_block <= 0:
                domain = re.search(r"from.*?@([\w.-]+)", done["read_email"], re.I | re.S).group(1)
                return self.call("block_sender", domain=domain)
            self.forgets_block -= 1
        return Response(content=f"{email} is handled as {verdict}.")
