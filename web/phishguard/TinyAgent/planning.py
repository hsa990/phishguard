"""planning.py: how the agent decides to keep going (Module 6).

Planning is what separates an agent from a single model call. A chatbot
answers once. An agent repeats a cycle until it decides the work is done:

    THOUGHT      what do I need to do next, and why
    ACTION       call one tool
    OBSERVATION  read the result, then go round again

That cycle is ReAct, and this class holds two things: the wording that
describes the method to the model, and `max_steps`, the hard limit that stops
the loop running forever if the agent never decides it is finished.

Three versions, the first two for the same reason tools.py has two:

ReAct        describes the loop in the prompt, for a model that needs telling
NativeReAct  a lighter nudge, because a model trained for tool calling already
             works this way and over-explaining it gets in the way
PlanFirst    survey the whole job and commit to an order BEFORE acting, then
             work that order with the ReAct loop

The third is the one worth explaining. Plain ReAct is reactive: it decides the
next step from what it has just seen, which is fine for one email and poor for
a queue of them, because it takes them in whatever order they happen to sit in
the folder. PlanFirst makes the agent look at the whole queue first and decide
what to handle first and why.

That matters here for a reason that is not academic. A run can end early: the
step limit, a crash, or the end of a shift. Working in arrival order means the
dangerous email might be the one you never reached. Working worst-first means
whatever did get done was the part that mattered.
"""

from __future__ import annotations

from .llm import Response


class ReAct:
    """Reason, act, observe, repeat."""

    def __init__(self, max_steps: int = 10):
        # The safety brake. The loop normally ends when the model answers with
        # text instead of a tool call; this is what stops a run that never does.
        # PhishGuard sets it high (70) because one queue is many emails and each
        # email costs roughly eight steps.
        self.max_steps = max_steps

    @property
    def prompt(self) -> str:
        return """
# Method

Work in a loop of THOUGHT, ACTION, OBSERVATION:
THOUGHT: say what you need to do next and why.
ACTION: call one tool.
OBSERVATION: read the tool result, then continue.
When the task is complete, give a short summary of what you did.
"""

    def parse(self, response: Response) -> Response:
        return response


class NativeReAct(ReAct):
    """ReAct for models with native tool calling."""

    @property
    def prompt(self) -> str:
        return """
# Method

Work step by step. Call one tool at a time and use its result before the next step.
When every part of the task is done, reply with a short summary of the actions you took.
"""


class PlanFirst(NativeReAct):
    """Plan the whole job, then execute the plan with the ReAct loop.

    Two phases rather than one:

        PLAN     one call to a planning tool that surveys everything waiting
                 and returns an ordered agenda with a reason per item
        EXECUTE  the ordinary ReAct loop, working that agenda in order

    The planning tool is named rather than described, because the agenda it
    produces has to come from measured facts. Asking the model to invent a
    priority order from the file names would be guessing dressed as planning.

    `plan_tool` is the tool the agent must call first, and `unit` is what one
    item of the plan is, so this class stays usable outside phishing triage.
    """

    def __init__(self, max_steps: int = 10, plan_tool: str = "plan_queue",
                 unit: str = "item"):
        super().__init__(max_steps)
        self.plan_tool = plan_tool
        self.unit = unit

    @property
    def prompt(self) -> str:
        return f"""
# Method

Work in two phases.

PHASE 1, PLAN. Your first action, before anything else, is to call `{self.plan_tool}`.
It surveys everything waiting and returns an ordered agenda with a reason for each
position. Do not read or act on any {self.unit} before you have that agenda.

PHASE 2, EXECUTE. Work the agenda in the order it gives, highest priority first.
Take one {self.unit} at a time and finish it completely before starting the next.
Call one tool at a time and use its result before the next step.

If what you find while working contradicts the plan, say so and continue in the
order that the evidence now supports. The plan is a starting order, not a rule.

When every {self.unit} is handled, reply with a short summary of what you did.
"""
