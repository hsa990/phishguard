"""tools.py: the tool registry (Module 5), web copy.

A tool is just a Python function the model is allowed to ask for. This file
describes tools to the model, checks what it asks for, and runs them.

Two differences from the command-line version:

* The approval gate does not call input(). It raises PendingApproval, which
  ends the request. The tool runs later, in a new request, only when the
  browser returns the signed action with an approval.
* A model outage raises straight through. The original turned every exception
  into text for the model, so the agent could carry on without a verdict.
"""

from __future__ import annotations

import inspect
import json
import os
from typing import Callable

from ..errors import CallLimit, ClientGone, NeedMoreTime, PendingApproval, ProviderError
from .llm import Response

TYPE_MAP = {str: "string", int: "integer", float: "number", bool: "boolean", list: "array", dict: "object"}
NAME_MAP = {"str": "string", "int": "integer", "float": "number", "bool": "boolean", "list": "array",
            "dict": "object"}
PASS_THROUGH = (ProviderError, NeedMoreTime, CallLimit, PendingApproval, ClientGone)


class ToolInputError(ValueError):
    """The model's request was wrong. The text goes back to it so it can correct itself."""


def tool_to_schema(function: Callable) -> dict:
    """Convert a Python function into the JSON schema the model reads.

    The docstring and type hints ARE the interface the model sees, so there is
    no second list of definitions to keep in step with the code.
    A parameter with no default is required; one with a default is optional.
    """
    properties, required = {}, []
    for name, parameter in inspect.signature(function).parameters.items():
        # `from __future__ import annotations` makes hints strings, so accept both.
        hint = parameter.annotation
        properties[name] = {"type": TYPE_MAP.get(hint) or NAME_MAP.get(str(hint), "string")}
        if parameter.default is inspect.Parameter.empty:
            required.append(name)
    return {
        "type": "function",
        "function": {
            "name": function.__name__,
            "description": inspect.getdoc(function) or "",
            "parameters": {"type": "object", "properties": properties, "required": required},
        },
    }


class Tools:
    """Registry plus the gates every call passes through."""

    def __init__(self, requires_approval: list[str] | None = None):
        self.registry: dict[str, dict] = {}
        self.requires_approval = requires_approval or []

    def add_tool(self, name: str, func: Callable, description: str = "") -> None:
        self.registry[name] = {"function": func, "description": description or (inspect.getdoc(func) or "")}

    def prepare(self, call: dict) -> tuple[str, dict]:
        """Check a request before anyone is asked to approve it."""
        name = call["function"]["name"]
        if name not in self.registry:
            raise ToolInputError(f"Tool '{name[:60]}' not found. Available tools: {', '.join(self.registry)}")
        args = call["function"].get("arguments") or "{}"
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except json.JSONDecodeError:
                raise ToolInputError(f"The arguments for '{name}' were not valid JSON. Send them again.") from None
        if not isinstance(args, dict):
            raise ToolInputError(f"The arguments for '{name}' must be a JSON object.")
        parameters = inspect.signature(self.registry[name]["function"]).parameters
        missing = [p for p, spec in parameters.items() if p not in args and spec.default is inspect.Parameter.empty]
        if missing:
            raise ToolInputError(f"Tool '{name}' is missing: {', '.join(missing)}.")
        kwargs = {k: v if isinstance(v, str) else json.dumps(v) for k, v in args.items() if k in parameters}
        return name, kwargs

    def execute(self, call: dict, approved: bool = False) -> str:
        """Run a registered tool. This is the only place a tool actually runs.

            1. Is it a real tool, called correctly?  If not, say so, so the model can fix it.
            2. Does it need approval?                 If so, stop here. A person decides.
            3. Does it run cleanly?                   A crash becomes text, an outage does not.

        The model never runs code. It names a tool and supplies arguments, and
        this method decides whether that happens.
        """
        try:
            name, kwargs = self.prepare(call)
        except ToolInputError as e:
            return str(e)
        if name in self.requires_approval and not approved:
            raise PendingApproval(name, kwargs)
        try:
            return str(self.registry[name]["function"](**kwargs))
        except PASS_THROUGH:
            raise
        except ToolInputError as e:
            return str(e)
        except Exception as e:
            return f"Tool '{name}' failed ({type(e).__name__}). Check the arguments, or continue without it."

    def observation(self, result: str) -> tuple[str, str]:
        return "tool", str(result)

    def is_done(self, response: Response) -> bool:
        """The agent's stopping mechanism: it answered instead of asking for a tool."""
        return not response.tool_calls and not response.malformed

    @property
    def schemas(self) -> list[dict]:
        return [tool_to_schema(tool["function"]) for tool in self.registry.values()]

    @property
    def prompt(self) -> str:
        return ""


class NativeTools(Tools):
    """Native function calling: schemas go in the request, not the prompt."""


def parse_frontmatter(text: str) -> tuple[dict, str]:
    """Split a SKILL.md into its header fields and its body."""
    text = text.replace("\r\n", "\n")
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

    Only each skill's name and one-line description are visible by default. The
    full playbook arrives when the agent activates it (progressive disclosure),
    so the agent pays for the one it actually needs.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.skill_names: list[str] = []

    def add_skill(self, path: str) -> None:
        with open(path, encoding="utf-8") as f:
            header, instructions = parse_frontmatter(f.read())
        name = header.get("name") or os.path.basename(os.path.dirname(path))

        def skill() -> str:
            return instructions

        skill.__name__ = name
        skill.__doc__ = ("Activate this skill to receive detailed instructions. Use it when: "
                         + header.get("description", ""))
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
