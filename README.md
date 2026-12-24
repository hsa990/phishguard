# PhishGuard: A TinyAgent for Automated Phishing Email Triage

CPIS 490 final project, Hisham Albaiti.

PhishGuard reads reported emails, runs its own checks, decides a verdict, and then performs the handling actions: it quarantines the message, opens a ticket with an SLA, drafts a warning to the user and can update the blocklist.

## Web app

Try it: **[phishguard490.vercel.app](https://phishguard490.vercel.app)**



https://github.com/user-attachments/assets/aaf35187-82d2-45cc-bf91-0488eb642589



The web version investigates one email at a time and shows each check, the evidence it found and the vote on the verdict as they happen. No action runs until a person approves it, and the server enforces that. Actions are simulated.

Each finding is numbered. Where specific words triggered it, selecting it lights them up in the email, and where none did, it says so. The score only sets the order of review: the agent proposes the verdict and the action.

<details>
<summary>Transcript of the 60-second film</summary>

A password reset. A familiar name. One character gives it away.

PhishGuard is a phishing triage project that puts the evidence in front of the reviewer. The inbox ranks reported emails using fixed checks. The score tells you where to start. A verdict comes later.

Open the case and select a finding. A zero in the sender domain lights up in the original message. Then follow the next marker. The reset link points to an IP address, and stays inactive in the preview. On mobile, tapping the finding takes you back to the highlighted message. The evidence stays in context.

The recorded run shows how the agent collects evidence, checks its recommendation, and pauses for a person to approve the proposed action. (In this recording, a script gave the approvals.)

Explore the case, watch the recorded run, or review the project on GitHub. PhishGuard. Trust the evidence.

</details>

- **Recorded run** replays a real saved run and needs no passcode. Live runs do.
- The web version sends email text to Google's Gemini API, so use the sample emails only. The command-line version below keeps email text on your machine.
- The code is in [`web/`](web/). [`web/README.md`](web/README.md) covers setup, design and limitations.

The rest of this page describes the command-line version.

## Structure

```
PhishGuard/
  TinyAgent/
    agent.py        The agent and the ReAct loop
    llm.py          Calls the local model through Ollama (Chapter 2)
    reasoning.py    Chain-of-Thought, self-consistency, verifier, reflection (Chapter 3)
    memory.py       Working memory: Memory, TrimmingMemory, SummarizationMemory, TriageMemory (Chapter 4)
    long_term_memory.py  Decided cases on disk, recalled by similarity (Chapter 4)
    tools.py        Tool registry: Tools, NativeTools, Skills, schemas, approval (Chapter 5)
    planning.py     ReAct, NativeReAct and PlanFirst planners (Chapter 6)
    multi_agent.py  SeniorAnalyst, the read-only second agent for escalations (Chapter 6)
    trajectory.py   Records every step for the audit trail
  phish_tools.py    The 17 checks and actions, including plan_queue and escalate_to_senior
  skills/           Playbooks loaded on demand: bec-playbook, credential-harvesting
  run_phishguard.py Runs the agent on the inbox
  CODE_WALKTHROUGH.md  File by file explanation, for presenting the project
  sample_inbox/     9 test emails: a two-wave campaign (001, 007) and a BEC case (009)
  case_memory.json  Long-term memory. Survives --reset, erased only by --forget
  workspace/        Created at runtime: inbox, quarantine, cleared, drafts, tickets.csv,
                    audit_log.txt, reasoning_log.txt
```

## Setup

1. Install Ollama from ollama.com and open it.
2. Pull the model. It must support native tool calling:
   ```
   ollama pull gemma4:e4b
   ```
3. Check it is running:
   ```
   curl http://localhost:11434
   ```

Python 3.9 or newer. No pip packages needed.

## Run

```
python3 run_phishguard.py --reset        # refill the inbox and triage everything
python3 run_phishguard.py 001.eml        # one email only
python3 run_phishguard.py --auto         # skip the approval questions
python3 run_phishguard.py --samples 5    # 5 reasoning samples instead of 3
python3 run_phishguard.py --samples 1    # one sample, no voting (baseline)
python3 run_phishguard.py --no-reflect   # turn reflection off
python3 run_phishguard.py --no-memory    # run without long-term memory (baseline)
python3 run_phishguard.py --forget       # erase long-term memory first
python3 run_phishguard.py --full-context # no working-memory compression
python3 run_phishguard.py --no-skills    # run without the playbooks (baseline)
python3 run_phishguard.py --prompt-tools # prompt based tool calling instead of native
python3 run_phishguard.py --no-planner   # folder order instead of a triage plan (baseline)
python3 run_phishguard.py --no-escalation # single agent, no senior analyst (baseline)
```

The agent asks before any action that changes something. Answer `y` to allow.

## Tools

| Tool | Type | Effect |
|---|---|---|
| `plan_queue` | planning | Surveys the whole inbox and returns an order to work in, worst first |
| `list_queue` | check | Lists emails waiting for triage |
| `read_email` | check | Sender, subject, body, links, attachments |
| `check_sender` | check | Allowlist, blocklist, lookalike domains, odd domain structure |
| `check_links` | check | Shorteners, raw IPs, http links, risky attachments, urgency wording |
| `check_identity` | check | Display name spoofing, Reply-To mismatch, financial asks, pressure plus secrecy |
| `check_history` | check | Whether the domain appeared in earlier tickets |
| `recall_similar_cases` | memory | Finds past emails similar to this one and what they were judged to be |
| `memory_stats` | memory | How many cases are remembered, across how many domains |
| `decide_verdict` | reasoning | Chain-of-Thought over the indicators, majority vote across samples, verifier check, one reflection |
| `escalate_to_senior` | multi-agent | Hands an uncertain email to a second, read-only agent that reasons with more samples |
| `quarantine_email` | action | Moves the email to quarantine |
| `clear_email` | action | Moves the email to cleared |
| `open_ticket` | action | Row in tickets.csv with severity and SLA date |
| `draft_user_warning` | action | Saves a notice in drafts, never sends it |
| `block_sender` | action | Adds a domain to blocklist.txt |
| `generate_report` | check | Writes the shift summary |

SLA by severity: High 4 hours, Medium 24 hours, Low 72 hours.

## Reasoning (Module 3)

`decide_verdict` is where the reasoning happens, in three stages:

1. **Chain-of-Thought** - the model works through sender, links, wording, then weighs them, and ends with one JSON object.
2. **Self-consistency** - the question is sampled several times (first at temperature 0, the rest at 0.7) and the majority verdict wins. The share that agreed becomes a confidence. Below 0.6 the email is treated as Suspicious for a human to confirm. Ties break toward the more severe verdict.
3. **Verifier and reflection** - a rule based verifier checks the verdict against the indicators the tools found. If it disagrees, the model reconsiders once with the objection in front of it.

Every decision, with all its samples, is written to `workspace/reasoning_log.txt`.

## Memory (Module 4)

Two kinds, because the module separates two problems.

**Working memory** is the conversation. `TriageMemory` keeps the system prompt, one
summary line per finished email, and full detail on the email in hand. Measured over
four emails: 61 messages under plain `Memory`, 2 under `TriageMemory`, 64 percent fewer
tokens resent per call. The three layers are ordered instructions, history, live work,
because models attend worst to the middle of their context.

**Long-term memory** is `case_memory.json`. Every decided case is stored when its ticket
is opened. Before deciding a new email the agent calls `recall_similar_cases`, and the
matches become part of the evidence the reasoning step sees. Retrieval uses embeddings
through `embeddinggemma` when it is available and falls back to word overlap when it is
not, so the project runs with only one model pulled.

Measured effect on a two-wave campaign:

| Email | Memory state | Outcome |
|---|---|---|
| 001.eml, first wave | Nothing recalled | Phishing, confidence 0.67, samples split 2 to 1 |
| 007.eml, second wave, different domain | Recalled 001 at similarity 0.36 | Phishing, confidence 1.0, all 3 agreed |

The verifier deliberately does not see recalled cases, so memory cannot influence the
independent check.

## Tools and Skills (Module 5)

A tool is a Python function the model is allowed to ask for. `tools.py` turns each
function into a schema using `inspect`, so the docstring and type hints are the
interface the model sees and nothing can drift out of step.

Three registries, each demonstrating one idea:

| Class | Tool list lives in | Model asks by | Used when |
|---|---|---|---|
| `Tools` | The system prompt | Replying with JSON | `--prompt-tools`. Works on a model with no tool training |
| `NativeTools` | The API request | A structured `tool_call` field | `--no-skills` |
| `Skills` | Same as native, plus playbooks | Activating a skill by name | Default |

**Skills** are tools whose result is instructions rather than an action. Only each
skill's name and one-line description are visible until the agent activates it, then
the full playbook arrives. The BEC playbook is 2,766 characters, paid for only when
it is relevant.

Measured on 009.eml, a business email compromise with no link and no attachment:

| Check | Result |
|---|---|
| `check_links` | No indicators found. The Assignment 4 tools would clear this email |
| `check_identity` | Free mail account posing as an executive; Reply-To to another domain; asks for a wire transfer; pressure plus secrecy |
| Verdict with the skill activated | Phishing, High, confidence 1.0, verifier agrees |

## Planning and multi-agent (Module 6)

**Planning.** `PlanFirst` makes the agent call `plan_queue` before it touches any email.
That tool runs the cheap deterministic checks on all nine, scores the indicators and
returns an order, worst first. Plain ReAct takes emails in whatever order the folder
gives them; if a run is cut short there, the dangerous email may be the one never
reached. The scores order the work, they do not decide it.

Measured on the sample inbox, with no model call:

| Position | Email | Risk | Why |
|---|---|---|---|
| 1 | 004.eml | high (22) | lookalike domain, raw IP link |
| 2 | 008.eml | high (22) | same campaign, same indicators |
| 3 | 009.eml | high (16) | free mail posing as an executive, Reply-To mismatch, wire request |
| ... | | | |
| 8 | 002.eml | low (0) | nothing found |
| 9 | 005.eml | low (0) | nothing found |

**Escalation.** When `decide_verdict` reports confidence below 0.6 or the verifier
objects, the agent calls `escalate_to_senior`. That spawns a second agent with a
different system prompt, 5 reasoning samples instead of 3, and **read-only tools**.
It can investigate and decide but owns nothing that changes the mailbox, so the triage
agent still carries out the action and the approval gate stays in one place.

Measured on 003.eml, a payroll pretext from a lookalike HR domain:

| Agent | Samples | Verdict | Confidence |
|---|---|---|---|
| Tier 1 | 3 | Legitimate | 0.33, split 1-1-1 |
| Senior analyst | 5 | Phishing | 1.0, unanimous |

Tier 1 alone would have cleared a phishing email.

## Safety

- Nothing is deleted. Emails are moved, so any mistake can be undone.
- Nothing is sent. Warnings are drafts on disk.
- Every action that changes state asks for approval first.
- `block_sender` refuses to block a domain that is on the allowlist.
- Every action is written to `workspace/audit_log.txt` with a timestamp, and every verdict to `workspace/reasoning_log.txt` with the samples behind it.
- Low confidence is treated as a reason to escalate, then to involve a person, rather than to guess.
- The senior analyst has no tools that change state. Judgement and action are separate.
- A recalled case is evidence, not proof. The email is still judged on its own indicators, and `case_memory.json` is readable JSON a person can correct.

## Next steps

1. Expand `sample_inbox/` into a labeled test set of about 30 emails, including several multi-wave campaigns.
2. Build the evaluation script and measure accuracy with memory on and off.
3. Measure tokens and latency with and without working-memory compression.
4. Add an analyst confirmation step so a corrected verdict is remembered as corrected.
5. Add the IMAP connection for the live mailbox demo.
