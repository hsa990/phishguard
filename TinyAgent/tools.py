"""tools.py: the tool registry (Module 5).

A tool is just a Python function the model is allowed to ask for. This file
does three jobs:

    1. Describe   turn a function into a schema the model can read
    2. Parse      read the model's reply and work out which tool it wants
    3. Execute    check it, ask the user if needed, run it, return the result

Three classes, each a step up from the one before:

Tools        Prompt-based tool calling. The tool list is written into the system
             prompt and the model replies with JSON it has been told to produce.
             This is how a model with no tool-calling training, such as Gemma 3,
             can still use tools.
NativeTools  Native function calling. The schemas go in the API request instead
             of the prompt, and the model returns a structured tool_call field.
             Cleaner, but only works on a model trained for it, such as Gemma 4.
Skills       Tools whose "result" is a set of instructions rather than an action.
             Loaded progressively: the model sees only the name and description
             until it activates one, then the full playbook arrives.

The split matters because it shows what native tool calling actually buys you.
Both paths do the same work. Only the plumbing differs, and seeing the prompt
version makes clear what the trained model is doing for free.
"""

from __future__ import annotations

import inspect
import json
import os
from typing import Any, Callable

from .llm import Response

TYPE_MAP = {
    str: "string",
    int: "integer",
    float: "number",
    bool: "boolean",
    list: "array",
    dict: "object",
}


def tool_to_schema(function: Callable) -> dict:
    """Convert a Python function into the JSON schema the model reads.

    This is why every tool in phish_tools.py has a careful docstring and real
    type hints: they ARE the interface the model sees. `inspect` reads the
    function signature, so there is no second list of tool definitions to keep
    in step with the code, and a tool cannot drift from its own description.

        def quarantine_email(email_file: str, reason: str) -> str:
            '''Move an email out of the inbox into quarantine...'''

    becomes

        {"type": "function", "function": {
            "name": "quarantine_email",
            "description": "<the docstring>",
            "parameters": {"type": "object",
                "properties": {"email_file": {"type": "string"},
                               "reason": {"type": "string"}},
                "required": ["email_file", "reason"]}}}

    A parameter with no default is required; one with a default is optional.
    """
    signature = inspect.signature(function)

    properties, required = {}, []
    for name, parameter in signature.parameters.items():
        # Python type hint -> JSON schema type. Anything unmapped becomes a string.
        properties[name] = {"type": TYPE_MAP.get(parameter.annotation, "string")}
        if parameter.default is inspect.Parameter.empty:
            required.append(name)          # no default means the model must supply it

    return {
        "type": "function",
        "function": {
            "name": function.__name__,
            "description": inspect.getdoc(function),
            "parameters": {
                "type": "object",
                "properties": properties,
                "required": required,
            },
        },
    }


class Tools:
    """Tool registry for the agent (prompt-based tool calling)."""

    def __init__(self, requires_approval: list[str] | None = None, auto_approve: bool = False):
        """requires_approval: tools the user must confirm before they run.
        auto_approve: skip the confirmation question (used in batch testing only).
        """
        self.registry = {}
        self.requires_approval = requires_approval or []
        self.auto_approve = auto_approve
        self.actions_taken = []

    def add_tool(self, name: str, func: Callable, description: str = "") -> None:
        """Register a tool that the agent can use."""
        self.registry[name] = {"function": func, "description": description or (inspect.getdoc(func) or "")}

    @property
    def descriptions(self) -> str:
        return "\n".join(
            f"`{tool}`: {self.registry[tool]['description']}" for tool in self.registry
        )

    @property
    def prompt(self) -> str:
        return f"""
# Tools

If needed, you can only use the following tools to assist you in completing tasks:

{self.descriptions}

To use a tool, respond with JSON: {{"tool": "name", "kwargs": {{"param": "value"}}}}
"""

    def parse(self, response: Response) -> Response:
        """Parse a JSON tool call from text."""
        text = response.content or ""

        if '"tool":' in text:
            start, end = text.find("{"), text.rfind("}") + 1
            try:
                tool_call = json.loads(text[start:end])
            except json.JSONDecodeError:
                return response
            return Response(
                content=response.content,
                reasoning=response.reasoning,
                tool_call=tool_call,
                metadata=response.metadata,
            )

        return response

    def execute(self, response: Response) -> Any:
        """Run a registered tool. This is the only place a tool actually runs.

        Four gates, in order, and each one can stop the call:

            1. Is it a real tool?   An unknown name returns a message listing the
                                    real ones, so the model can correct itself
                                    instead of the run dying.
            2. Does it need approval?  A tool that changes state asks the user
                                    first. A refusal is reported back as an
                                    observation, so the agent carries on.
            3. Does it run cleanly?  An exception is caught and returned as text,
                                    again so the agent can react rather than crash.
            4. Record it.           Every successful call is logged for the audit
                                    trail.

        Note what the model never does here: it never runs code. It names a tool
        and supplies arguments, and this method decides whether that happens.
        """
        tool_call = response.tool_call
        name, kwargs = tool_call["tool"], tool_call.get("kwargs", {})

        # Gate 2: human in the loop, for anything that changes state on disk.
        if name in self.registry and name in self.requires_approval and not self.auto_approve:
            print(f"\nThe agent wants to run: {name}({kwargs})")
            answer = input("Allow? [y/N] ").strip().lower()
            if answer not in ("y", "yes"):
                # Reported as an observation, not an error: the agent sees the
                # refusal, and can explain or move on.
                return f"Tool '{name}' was denied by the user."

        # Gate 1 and 3.
        if name in self.registry:
            try:
                result = self.registry[name]["function"](**kwargs)
            except Exception as e:
                # A bad argument becomes feedback, not a crash. The model usually
                # fixes it on the next step once it reads the message.
                return f"Tool '{name}' failed: {e}"
            self.actions_taken.append({"tool": name, "kwargs": kwargs})   # gate 4
            return result

        # Hallucinated tool name. Say what exists so the next attempt can be right.
        return f"Tool '{name}' not found. Available tools: {', '.join(self.registry)}"

    def observation(self, result: str) -> tuple[str, str]:
        return "user", f"OBSERVATION: {result}"

    def is_done(self, response: Response) -> bool:
        """The agent's stopping mechanism."""
        if not response.tool_call:
            return True
        if response.tool_call["tool"] == "final_answer":
            response.content = str(response.tool_call.get("kwargs", ""))
            return True
        return False

    @property
    def schemas(self) -> None:
        """Only used for native tool calling."""
        return None


class NativeTools(Tools):
    """Tool registry using native function calling (Gemma 4 E4B)."""

    @property
    def schemas(self) -> list[dict]:
        return [tool_to_schema(tool["function"]) for tool in self.registry.values()]

    @property
    def prompt(self) -> str:
        """Empty because native tool calling does not need a tool prompt."""
        return ""

    def parse(self, response: Response) -> Response:
        if not response.tool_call:
            return response

        args = response.tool_call["function"]["arguments"]
        if isinstance(args, str):
            args = json.loads(args)
        tool_call = {"tool": response.tool_call["function"]["name"], "kwargs": args}

        return Response(
            content=response.content,
            reasoning=response.reasoning,
            tool_call=tool_call,
            metadata=response.metadata,
        )

    def observation(self, result: str) -> tuple[str, str]:
        # Native calling has its own message role for tool results. The prompt
        # based path has to fake one by sending it as a user message.
        return "tool", str(result)

    def is_done(self, response: Response) -> bool:
        # Nothing to parse for: the API tells us directly whether a tool was called.
        return not response.tool_call


def parse_frontmatter(text: str) -> tuple[dict, str]:
    """Split a SKILL.md into its header fields and its body.

    A skill file looks like this:

        ---
        name: bec_playbook
        description: How to spot business email compromise
        ---
        <the instructions, which can be as long as they need to be>

    The book's version uses PyYAML for this. A hand-rolled parser is used here
    instead so the project keeps its no-dependency rule, and the header only
    ever holds simple `key: value` lines, which does not need a YAML engine.
    """
    parts = text.split("---", 2)
    if len(parts) < 3:
        return {}, text.strip()

    header = {}
    for line in parts[1].strip().splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            header[key.strip()] = value.strip()
    return header, parts[2].strip()


class Skills(NativeTools):
    """Tools whose result is expert instructions rather than an action.

    A tool DOES something: it moves a file, writes a row, sends a request.
    A skill TELLS the agent how to do something. Activating one returns a
    playbook, which then sits in the context and shapes the steps that follow.

    The reason this is not simply pasted into the system prompt is progressive
    disclosure. Only each skill's name and one-line description are visible by
    default; the full playbook arrives only when the agent decides it is
    relevant and activates it. Three playbooks of 400 words each would cost
    1,200 words of context on every single call, most of it irrelevant to the
    email in hand. This way the agent pays for the one it actually needs.

    The agent still has to recognise when a skill applies, which is why the
    description matters as much as the instructions.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.skill_names: list[str] = []        # kept apart so they can be reported

    def add_skill(self, path: str) -> None:
        """Load one SKILL.md file and register it as a callable tool."""
        with open(path, encoding="utf-8") as f:
            header, instructions = parse_frontmatter(f.read())

        name = header.get("name") or os.path.basename(os.path.dirname(path))
        description = header.get("description", "")

        # The skill becomes a zero-argument function that returns its own body.
        # Closing over `instructions` is what makes the playbook arrive only
        # when the agent calls it.
        def skill() -> str:
            return instructions

        skill.__name__ = name
        skill.__doc__ = (
            f"Activate this skill to receive detailed instructions. Use it when: {description}"
        )
        self.add_tool(name, skill, skill.__doc__)
        self.skill_names.append(name)

    def add_skills_from(self, folder: str) -> int:
        """Load every skills/<name>/SKILL.md under a folder. Returns how many loaded."""
        if not os.path.isdir(folder):
            return 0
        before = len(self.skill_names)
        for entry in sorted(os.listdir(folder)):
            path = os.path.join(folder, entry, "SKILL.md")
            if os.path.exists(path):
                self.add_skill(path)
        return len(self.skill_names) - before

    @property
    def prompt(self) -> str:
        """Native tool calling needs no tool list, but skills need a nudge.

        The schemas already tell the model these skills exist. What they do not
        convey is that activating one early is worth a step, so that is said here.
        """
        if not self.skill_names:
            return ""
        return (
            "\n# Skills\n\n"
            "Some tools are skills: activating one returns a detailed playbook "
            "rather than performing an action. Activate a skill when its description "
            "matches the email in front of you, and do it before deciding a verdict, "
            "because the playbook may name indicators the standard checks do not cover.\n"
            f"Available skills: {', '.join(self.skill_names)}.\n"
        )
