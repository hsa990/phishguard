"""multi_agent.py: a second agent for the cases the first one is unsure about (Module 6).

One agent doing everything is the simplest design and usually the right one.
This file exists because of a specific problem that one agent cannot solve by
trying harder: when the triage agent is genuinely uncertain, its three samples
disagree and its confidence drops below the threshold, and more samples from
the same agent with the same prompt mostly produce more of the same answer.

What a real SOC does there is escalate. Tier 1 handles volume and recognises
the clear cases. Anything unclear goes to tier 2, who looks at it differently,
not merely longer.

So PhishGuard has two agents:

    Triage agent (run_phishguard.py)
        Works the whole queue. Has every tool, including the ones that move
        files and write tickets. Fast settings: 3 reasoning samples.

    SeniorAnalyst (this file)
        Called only on escalation. Different prompt: told what tier 1 tends to
        miss and to look for the reading that was not taken. Slower settings:
        5 reasoning samples. Read-only tools and skills.

The important design decision is in that last line. The senior analyst CANNOT
act. It has the checking tools and the playbooks, and none of the tools that
move a file, write a ticket or block a domain. It returns an opinion, and the
triage agent carries out the action.

That is deliberate. Judgement and action are separated, so an escalation adds a
second opinion without adding a second thing that can change the mailbox. It
also keeps the approval gate in one place: the user still approves every action
once, from the agent they have been watching.
"""

from __future__ import annotations

from .agent import TinyAgent
from .llm import LLM
from .memory import Memory
from .planning import NativeReAct
from .tools import Skills

SENIOR_PROMPT = """You are a senior security analyst. A tier 1 agent has triaged an
email, was not confident, and escalated it to you.

Your job is not to repeat their work. It is to look at the email the way they did not.

WHAT TIER 1 TENDS TO MISS
- An attack that carries no link at all, so a clean link check reads as safe.
- A display name that matches a real person while the address does not.
- A request that is ordinary in isolation and wrong for who is asking.
- A legitimate email that merely looks alarming: a real invoice that is genuinely
  urgent, a real password expiry from the organisation's own domain.
- A campaign the agent has seen before under a different sender.

HOW TO WORK
1. Read the email yourself. Do not take the tier 1 summary as settled.
2. Run the checks again, including check_identity, which is the one that catches
   attacks with no link.
3. Activate a skill if one matches. The playbooks name indicators the standard
   checks do not cover.
4. Use decide_verdict, which will run more samples for you than tier 1 used.
5. Say plainly whether you agree with tier 1 or not, and what they missed.

You have no tools that change anything. You give an opinion and the tier 1 agent
carries it out. Finish with a short verdict: the classification, the severity, the
single most important indicator, and whether a human should look at it anyway.
"""


class SeniorAnalyst:
    """A second opinion on one email. Read-only: it advises, it does not act."""

    def __init__(self, model: str, read_only_tools: list, skills_folder: str | None = None,
                 samples: int = 5, max_steps: int = 25, reasoner=None):
        self.model = model
        self.read_only_tools = read_only_tools
        self.skills_folder = skills_folder
        self.samples = samples
        self.max_steps = max_steps
        # The shared reasoning engine. Handed in rather than created here so the
        # senior analyst can raise its sample count for the duration of a review
        # and put it back afterwards. Without this the senior would silently
        # reason at tier 1's settings, which is most of the point of escalating.
        self.reasoner = reasoner
        self.consultations: list[dict] = []

    def review(self, email_file: str, tier1_verdict: str, tier1_confidence: float,
               tier1_indicators: str, reason: str) -> str:
        """Run a fresh agent over one email and return its opinion."""
        # A new agent each time, with empty memory. That is the point: the
        # senior analyst must not inherit the reasoning that produced the
        # uncertain verdict, or it would be anchored to it before it starts.
        tools = Skills(requires_approval=[], auto_approve=True)
        for func in self.read_only_tools:
            tools.add_tool(func.__name__, func)
        if self.skills_folder:
            tools.add_skills_from(self.skills_folder)

        agent = TinyAgent(
            llm=LLM(model=self.model, think=True, temperature=0),
            system_prompt=SENIOR_PROMPT,
            memory=Memory(),
            tools=tools,
            planner=NativeReAct(max_steps=self.max_steps),
        )

        task = (
            f"Review {email_file}.\n\n"
            f"Tier 1 reached: {tier1_verdict}, confidence {tier1_confidence}.\n"
            f"Indicators they recorded: {tier1_indicators}\n"
            f"Reason for escalation: {reason}\n\n"
            f"Give your own verdict."
        )

        # Reason harder for this one email, then put the setting back so the
        # triage agent's own later calls are unaffected.
        previous_samples = getattr(self.reasoner, "samples", None)
        if self.reasoner is not None:
            self.reasoner.samples = self.samples
        try:
            opinion = agent.run(task)
        finally:
            if previous_samples is not None:
                self.reasoner.samples = previous_samples

        self.consultations.append({
            "email": email_file,
            "tier1": tier1_verdict,
            "tier1_confidence": tier1_confidence,
            "reason": reason,
            "opinion": opinion,
            "steps": len(agent.trajectory.runs[-1]["steps"]) if agent.trajectory.runs else 0,
        })
        return opinion
