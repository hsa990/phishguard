"""TinyAgent.

Two modes:
1. Simple mode (Chapters 1 to 3): no tools, one step, used by evaluate.py
2. Agent mode (Chapters 4 to 6): memory + tools + ReAct loop, used by run_agent.py
"""

from __future__ import annotations

from .llm import LLM, Response
from .memory import Memory
from .planning import ReAct
from .tools import Tools
from .trajectory import Trajectory


class TinyAgent:
    """A minimal, modular, and educational agent framework."""

    def __init__(
        self,
        llm: LLM,
        system_prompt: str | None = None,
        few_shot: list[dict] | None = None,
        memory: Memory | None = None,
        tools: Tools | None = None,
        planner: ReAct | None = None,
    ):
        self.llm = llm
        self.system_prompt = system_prompt
        self.few_shot = few_shot or []
        self.memory = memory
        self.tools = tools
        self.planner = planner

        self.trajectory = Trajectory()

        # Agent mode: build the full system prompt once and put it in memory
        if self.memory is not None:
            prompt = (self.system_prompt or "You are a helpful assistant.") + "\n"
            if self.planner:
                prompt += self.planner.prompt
            if self.tools:
                prompt += self.tools.prompt
            self.memory.add("system", prompt)

    def run(self, task: str) -> str:
        """Run the agent on a task."""
        self.trajectory.initialize(task)

        # Simple mode (no memory, no tools)
        if self.memory is None:
            return self._simple_step(task)

        # Agent mode: the autonomy loop
        self.memory.add("user", task)
        max_steps = self.planner.max_steps if self.planner else 10
        for _ in range(max_steps):
            result = self._step()
            if result is not None:
                return result

        return "Max steps reached without completion."

    def _build_messages(self, task: str) -> list[dict]:
        """Context engineering: system prompt, then examples, then the task."""
        messages = []
        if self.system_prompt:
            messages.append({"role": "system", "content": self.system_prompt})
        messages.extend(self.few_shot)
        messages.append({"role": "user", "content": task})
        return messages

    def _simple_step(self, task: str) -> str:
        """One LLM call, no tools (Chapters 1 to 3)."""
        response = self.llm.generate(self._build_messages(task))
        self.trajectory.add(response)
        return response.content

    def _step(self) -> str | None:
        """One step of the ReAct loop. Returns the answer, or None to continue."""
        # THOUGHT
        response = self.llm.generate(
            self.memory.get_messages(), tools=self.tools.schemas if self.tools else None
        )
        self.memory.add("assistant", response.content, tool_call=response.tool_call)

        if self.planner:
            response = self.planner.parse(response)
        if self.tools:
            response = self.tools.parse(response)

        # ANSWER: stopping mechanism
        if self.tools is None or self.tools.is_done(response):
            self.trajectory.add(response)
            return response.content

        return self._execute_action(response)

    def _execute_action(self, response: Response) -> None:
        """Execute a tool action."""
        # ACTION
        result = self.tools.execute(response)

        # OBSERVATION
        role, observation = self.tools.observation(result)
        self.memory.add(role, observation)
        self.trajectory.add(response, observation)

        print(f"  ACTION: {response.tool_call['tool']}({response.tool_call.get('kwargs', {})})")
        print(f"  OBSERVATION: {str(result)[:200]}")
        return None
