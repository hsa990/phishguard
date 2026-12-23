"""Run PhishGuard on the inbox.

Usage:
    python3 run_phishguard.py                triage everything in the inbox
    python3 run_phishguard.py 001.eml        triage one email only
    python3 run_phishguard.py --auto         skip the approval questions
    python3 run_phishguard.py --reset        refill the inbox from sample_inbox
    python3 run_phishguard.py --samples 5    use 5 reasoning samples instead of 3
    python3 run_phishguard.py --samples 1    one sample, no voting (for comparison)
    python3 run_phishguard.py --no-reflect   turn reflection off (for comparison)
    python3 run_phishguard.py --no-memory    run without long-term memory (baseline)
    python3 run_phishguard.py --forget       erase long-term memory before starting
    python3 run_phishguard.py --full-context keep every message (no working-memory compression)
    python3 run_phishguard.py --no-skills    run without the skill playbooks (baseline)
    python3 run_phishguard.py --prompt-tools call tools by prompting instead of natively
    python3 run_phishguard.py --no-planner   work in folder order, no triage plan (baseline)
    python3 run_phishguard.py --no-escalation no senior analyst, single agent only

The reasoning flags exist so the effect of extra test-time compute can be measured.
The memory flags exist for the same reason: --no-memory and --forget give a clean
baseline to compare against a run where the agent remembers earlier cases.
"""

from __future__ import annotations

import os
import shutil
import sys

import phish_tools as pt
from TinyAgent import (
    LLM, CaseMemory, EmbeddingModel, Memory, NativeReAct, NativeTools, PlanFirst,
    ReasoningEngine, SeniorAnalyst, Skills, TinyAgent, Tools, TriageMemory,
)

MODEL = "gemma4:e4b"       # needs native tool calling
EMBEDDING_MODEL = "embeddinggemma"  # optional; retrieval falls back to token overlap
SKILLS_FOLDER = "skills"   # each subfolder holding a SKILL.md becomes one skill
SENIOR_SAMPLES = 5         # the senior analyst reasons harder than tier 1 does

SYSTEM_PROMPT = """You are PhishGuard, a tier 1 security analyst who triages reported emails.

You do not only give an opinion. You gather evidence, reason about it, and then carry out the handling actions with your tools.

BEFORE YOU START
Call plan_queue once. It surveys the whole inbox and returns an order to work in,
worst first, with a reason for each position. Work that order. If a run is cut
short, the dangerous mail should already be handled.

PROCESS FOR EACH EMAIL
1. read_email to see the content.
2. check_sender, check_links and check_identity to gather indicators. Run all three.
   check_identity is the one that catches business email compromise, which carries no
   link and no attachment, so a clean link check does not mean the email is safe.
3. If a skill matches what you are looking at, activate it before deciding. A skill
   returns a playbook that names indicators the standard checks do not cover.
4. recall_similar_cases to see whether anything like this has been triaged before.
5. decide_verdict to reason over the indicators and the recalled cases together. This runs
   Chain-of-Thought several times, takes the majority verdict and verifies it. Use the
   verdict and severity it returns.
6. If decide_verdict reports low confidence or a verifier objection, call
   escalate_to_senior. A senior analyst agent re-examines the email independently
   and gives an opinion. It cannot act, so you carry out whatever it concludes.
7. quarantine_email for Phishing or Suspicious, clear_email for Legitimate.
8. open_ticket with the verdict, severity and indicators from step 5. This also stores the
   case in long-term memory, so later emails can be compared against it. If the case was
   escalated, say so in the indicators.
9. draft_user_warning for Phishing or Suspicious only, to the address in the To field.
10. Move to the next email on the plan.

RULES
- Work on one email at a time and finish it before starting the next.
- Do not overrule decide_verdict unless the evidence plainly contradicts it. If you do, say why.
- A recalled case is evidence, not proof. A sender seen before as phishing raises suspicion,
  but this email still has to be judged on its own indicators.
- The plan sets the order, not the verdict. If what you find contradicts the plan's risk
  estimate, say so and carry on.
- Only block a domain if the user asks you to.
- When every email is handled, call generate_report and then give a short summary.
"""


def reset() -> None:
    """Put the sample emails back and clear previous results."""
    if os.path.exists(pt.WORKSPACE):
        shutil.rmtree(pt.WORKSPACE)
    pt._ensure()
    for name in sorted(os.listdir("sample_inbox")):
        shutil.copy(os.path.join("sample_inbox", name), os.path.join(pt.INBOX, name))
    print(f"Inbox refilled with {len(os.listdir(pt.INBOX))} emails, previous results cleared.\n")


def flag_value(name: str, default: int) -> int:
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            try:
                return int(sys.argv[i + 1])
            except ValueError:
                pass
    return default


def main() -> None:
    skip = {"--auto", "--reset", "--no-reflect", "--samples"}
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--samples" in sys.argv:  # drop the number that follows --samples
        args = [a for a in args if not a.isdigit()]
    auto = "--auto" in sys.argv
    samples = flag_value("--samples", 3)
    reflect = "--no-reflect" not in sys.argv
    use_memory = "--no-memory" not in sys.argv
    full_context = "--full-context" in sys.argv
    use_skills = "--no-skills" not in sys.argv
    prompt_tools = "--prompt-tools" in sys.argv
    use_planner = "--no-planner" not in sys.argv
    use_escalation = "--no-escalation" not in sys.argv

    # --forget wipes long-term memory. --reset only clears the inbox and tickets,
    # because what the agent has learned is meant to outlive a single run.
    if "--forget" in sys.argv and os.path.exists(pt.CASE_MEMORY_PATH):
        os.remove(pt.CASE_MEMORY_PATH)
        print("Long-term memory erased.")

    if "--reset" in sys.argv or not os.path.exists(pt.INBOX) or not os.listdir(pt.INBOX):
        reset()

    task = (
        f"Triage the email {args[0]} and handle it fully."
        if args
        else "Triage every email in the inbox and handle each one fully."
    )

    # Long-term memory: decided cases on disk, retrieved by similarity.
    if use_memory:
        pt.MEMORY = CaseMemory(
            path=pt.CASE_MEMORY_PATH,
            embedding_model=EmbeddingModel(model=EMBEDDING_MODEL),
        )

    # The reasoning layer gets its own LLM handle so its temperature can vary
    # without disturbing the agent's own tool-calling calls.
    pt.REASONER = ReasoningEngine(
        llm=LLM(model=MODEL, think=True),
        samples=samples,
        temperature=0.7,
        reflect=reflect,
        log_path=pt.REASONING_LOG,
    )

    # The second agent (Module 6). Built here, used only when the triage agent
    # escalates. It gets READ_ONLY_TOOLS, so it can investigate and decide but
    # never act, and the shared reasoner so it can raise the sample count from
    # tier 1's 3 to its own 5 for the duration of a review.
    if use_escalation:
        pt.SENIOR = SeniorAnalyst(
            model=MODEL,
            read_only_tools=pt.READ_ONLY_TOOLS,
            skills_folder=SKILLS_FOLDER if use_skills else None,
            samples=SENIOR_SAMPLES,
            reasoner=pt.REASONER,
        )

    # The tool registry. Three choices here, and each one is a Module 5 idea:
    #
    #   Skills       native tool calling plus playbooks loaded on demand (default)
    #   NativeTools  native tool calling only, no playbooks (--no-skills)
    #   Tools        prompt based tool calling, for a model with no native support
    #                (--prompt-tools). The tool list goes in the system prompt and
    #                the model replies with JSON it has been told to produce.
    if prompt_tools:
        tools = Tools(requires_approval=pt.WRITE_TOOLS, auto_approve=auto)
    elif use_skills:
        tools = Skills(requires_approval=pt.WRITE_TOOLS, auto_approve=auto)
    else:
        tools = NativeTools(requires_approval=pt.WRITE_TOOLS, auto_approve=auto)

    for func in pt.ALL_TOOLS:
        tools.add_tool(func.__name__, func)

    # Skills are registered the same way tools are, because to the agent that is
    # what they are: something it can call. What comes back is instructions
    # rather than an action.
    skills_loaded = tools.add_skills_from(SKILLS_FOLDER) if isinstance(tools, Skills) else 0

    # Working memory. TriageMemory folds each finished email into one line so a
    # long queue does not fill the context window. --full-context disables that
    # so the two can be compared.
    working_memory = Memory() if full_context else TriageMemory()

    # PlanFirst makes the agent survey the queue and commit to an order before
    # acting. NativeReAct takes the emails in whatever order the folder gives.
    planner = (PlanFirst(max_steps=90, plan_tool="plan_queue", unit="email")
               if use_planner else NativeReAct(max_steps=70))

    agent = TinyAgent(
        llm=LLM(model=MODEL, think=True, temperature=0),
        system_prompt=SYSTEM_PROMPT,
        memory=working_memory,
        tools=tools,
        planner=planner,
    )

    print(f"TASK: {task}")
    print(f"REASONING: {samples} sample(s) per verdict, reflection {'on' if reflect else 'off'}")
    print(f"WORKING MEMORY: {'full context, no compression' if full_context else 'TriageMemory, compressed per email'}")
    print(f"PLANNING: {'PlanFirst, worst first' if use_planner else 'ReAct, folder order'}"
          f" | escalation {'on, senior analyst with ' + str(SENIOR_SAMPLES) + ' samples' if use_escalation else 'off'}")
    kind = "prompt based" if prompt_tools else "native"
    print(f"TOOLS: {len(tools.registry) - skills_loaded} tools, {kind} calling"
          + (f", {skills_loaded} skill(s) loaded: {', '.join(tools.skill_names)}"
             if skills_loaded else ", no skills"))
    if use_memory:
        print(f"LONG-TERM MEMORY: {pt.memory_stats()}\n")
    else:
        print("LONG-TERM MEMORY: off\n")

    answer = agent.run(task)

    print("\n=== SUMMARY ===")
    print(answer)

    print("\n=== ACTIONS TAKEN ===")
    for i, action in enumerate(tools.actions_taken, 1):
        print(f"{i}. {action['tool']}({action['kwargs']})")

    if pt.REASONER.traces:
        print("\n=== REASONING ===")
        total = sum(t["decision"]["tokens"] for t in pt.REASONER.traces)
        for t in pt.REASONER.traces:
            d = t["decision"]
            print(f"{d['verdict']:<11} confidence {d['confidence']:<5} votes {d['votes']}"
                  f"{'  reflected' if d['reflected'] else ''}")
        print(f"Reasoning tokens used: {total}")

    skills_used = [a["tool"] for a in tools.actions_taken
                   if a["tool"] in getattr(tools, "skill_names", [])]
    if skills_used:
        print("\n=== SKILLS ACTIVATED ===")
        for name in dict.fromkeys(skills_used):
            print(f"{name}")

    if use_escalation and pt.SENIOR and pt.SENIOR.consultations:
        print("\n=== ESCALATIONS ===")
        for c in pt.SENIOR.consultations:
            print(f"{c['email']}: tier 1 said {c['tier1']} at confidence "
                  f"{c['tier1_confidence']}, escalated because {c['reason']}")
            print(f"  senior analyst took {c['steps']} steps")

    print("\n=== MEMORY ===")
    w = working_memory.stats()
    print(f"Working: {w['messages']} messages in context, about {w['approx_tokens']} tokens"
          + (f", {w['emails_summarised']} email(s) compressed to one line each"
             if "emails_summarised" in w else " (no compression)"))
    if use_memory:
        print(f"Long-term: {pt.memory_stats()}")
        print(f"Stored in {pt.CASE_MEMORY_PATH}, which survives --reset.")

    print("\nResults are in the workspace folder: quarantine, cleared, tickets.csv,"
          " drafts, audit_log.txt, reasoning_log.txt")


if __name__ == "__main__":
    main()
