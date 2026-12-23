"""trajectory.py: the record of what the agent did (Module 2).

Memory is what the agent can still see. The trajectory is the full history of
what happened, kept whether or not it is still in context. The two are
deliberately separate: working memory gets compressed to save tokens, and the
trajectory does not, because an audit trail that drops the middle of a run is
not an audit trail.

One Step is one pass of the ReAct loop:

    thought      the model's reasoning, when it is available
    action       the tool it called
    observation  what that tool returned
    answer       set instead of action/observation on the final step
    metadata     model and token counts for that call

A run holds a list of steps, and the Trajectory holds a list of runs.
"""

from __future__ import annotations

from dataclasses import dataclass

from .llm import Response


@dataclass
class Step:
    """A single step in an agent's trajectory."""

    thought: str = ""
    action: dict | None = None
    observation: str | None = None
    answer: str | None = None
    metadata: dict | None = None


class Trajectory:
    """Records agent execution as a sequence of runs."""

    def __init__(self) -> None:
        self.runs: list[dict] = []

    def initialize(self, query: str) -> None:
        """Register a new run with the given query."""
        self.runs.append({"query": query, "steps": []})

    def add(self, response: Response, observation: str | None = None) -> None:
        """Record a step from a Response, optionally with an observation."""
        step = Step(
            thought=response.reasoning or "",
            metadata=response.metadata,
        )
        if observation is not None:
            step.action = response.tool_call
            step.observation = observation
        else:
            step.answer = response.content

        self.runs[-1]["steps"].append(step)

    def print_last_run(self) -> None:
        """Simple text view of the latest run (stand-in for TrajectoryViewer)."""
        if not self.runs:
            print("No runs yet.")
            return
        run = self.runs[-1]
        print("QUERY:", run["query"][:200])
        for i, step in enumerate(run["steps"], 1):
            print(f"\n--- Step {i} ---")
            if step.thought:
                print("THOUGHT:", step.thought[:800])
            if step.action:
                print("ACTION:", step.action)
                print("OBSERVATION:", step.observation)
            if step.answer:
                print("ANSWER:", step.answer)
            print("METADATA:", step.metadata)
