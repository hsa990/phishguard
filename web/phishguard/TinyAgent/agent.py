"""TinyAgent, web copy.

Same loop as the original: THOUGHT, ACTION, OBSERVATION, repeat. The original
runs it inside one `for`, which cannot survive a request ending. Here each half
of a step is its own method, so runner.py can stop between any two of them,
store the messages, and pick up later in a new process:

    think()     THOUGHT       one model call, reply added to memory
    observe()   OBSERVATION   a tool's result added to memory

`run()` is still the plain loop, built from the same two halves.
"""

from __future__ import annotations

from .llm import LLM, Response
from .memory import Memory
from .planning import ReAct
from .tools import Tools


class TinyAgent:
    """A minimal, modular, and educational agent framework."""

    def __init__(self, llm: LLM, system_prompt: str, memory: Memory, tools: Tools,
                 planner: ReAct, messages: list[dict] | None = None):
        self.llm = llm
        self.memory = memory
        self.tools = tools
        self.planner = planner
        if messages:
            self.memory.restore(messages)          # resuming: the prompt is already in there
        else:
            self.memory.add("system", system_prompt + "\n" + planner.prompt + tools.prompt)

    def begin(self, task: str) -> None:
        self.memory.add("user", task)

    def think(self) -> Response:
        """One model call. Memory changes only if the call succeeded."""
        response = self.llm.generate(self.memory.get_messages(), tools=self.tools.schemas, temperature=0)
        response = self.planner.parse(response)
        self.memory.add("assistant", response.content, tool_calls=response.tool_calls)
        return response

    def observe(self, call: dict, result: str) -> None:
        role, observation = self.tools.observation(result)
        self.memory.add(role, observation, tool_call_id=call["id"], name=call["function"]["name"])

    def run(self, task: str) -> str:
        """The uninterrupted loop, for tools that need no approval."""
        self.begin(task)
        for _ in range(self.planner.max_steps):
            response = self.think()
            if self.tools.is_done(response):
                return response.content
            for call in response.tool_calls:
                self.observe(call, self.tools.execute(call))
        return "Max steps reached without completion."
