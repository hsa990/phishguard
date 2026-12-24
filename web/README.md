# PhishGuard on the web

A web version of PhishGuard, the phishing triage agent built for CPIS 490 (Agentic AI). It investigates one reported email at a time, shows its evidence as it works, and asks before it does anything.

The command-line version in the folder above is unchanged. This folder holds its own copy of the agent.

## Run it on Windows

You need Python 3.12 or newer and Node.js 22 or newer. All commands are for PowerShell, from this `web` folder.

1. Install the front-end packages. If PowerShell blocks `npm`, `npm.cmd` works without changing any setting.

   ```powershell
   npm.cmd install
   ```

2. Create `.env.local`. This makes a random passcode and signing secret for you.

   ```powershell
   python tools/setup_env.py
   ```

3. Get a key from [Google AI Studio](https://aistudio.google.com/apikey), open the file and paste it after `GEMINI_API_KEY=`. Your demo passcode is in the same file.

   ```powershell
   notepad .env.local
   ```

4. Build the page and start the server, then open <http://localhost:8000>.

   ```powershell
   npm.cmd run build
   ```

   ```powershell
   python dev_server.py
   ```

If `python` is not found, use `py` instead. While editing the page, run `npm.cmd run dev` in a second window and open <http://localhost:5173>, which reloads by itself.

### Tests

```powershell
python -m unittest discover -s tests -t .
```

```powershell
npm.cmd test
```

To click through the page without a key, use the scripted test model. Its passcode is `test-passcode`, and its answers are not real.

```powershell
python tests/fake_server.py --split
```

## Environment variables

They are read by the server only. On this PC they live in `.env.local`, which git ignores. Online they are set in Vercel.

| Name | Needed | What it does |
|---|---|---|
| `LLM_PROVIDER` | no | `gemini` (default) or `ollama` |
| `LLM_MODEL` | no | Defaults to `gemma-4-26b-a4b-it`, or `gemma4:e4b` for Ollama |
| `GEMINI_API_KEY` | for Gemini | The model key |
| `DEMO_PASSCODE` | yes | Visitors type it to start a live run. At least 8 characters |
| `STATE_SECRET` | yes | Signs paused runs. At least 32 characters. Use a different one online |
| `LLM_THINKING` | no | `high` (default) or `minimal` |
| `OLLAMA_URL` | no | Defaults to `http://localhost:11434` |

## How it is built

```
src/            the page: React, TypeScript, Tailwind
api/            four small Vercel functions: plan, start, continue, approve
phishguard/     the back end, Python standard library only
  TinyAgent/      the course framework, adapted so a run can pause
  skills/         the two playbooks
  providers/      gemini.py and ollama.py behind one interface
  phish_tools.py  the tools, with the original detection rules
  runner.py       drives one email, step by step
  policy.py       rules an action must pass before you are asked
  signing.py      signs the paused run
  api.py          the four endpoints, shared by Vercel and dev_server.py
samples/        001 to 009 from the original, 010 prompt injection, 011 faked sender
recorded/       a real saved run
tests/          back-end tests and the scripted model
tools/          setup_env.py and record_run.py
```

**One run.** The page sends one email to `start`. Each agent step is streamed back as a line of JSON. After every step the server also sends the whole run as a signed token, so a dropped connection or the 300 second limit costs nothing: the page sends the token to `continue` and the run carries on.

**Approval.** When the agent wants to quarantine, clear, open a ticket, draft a warning or block a sender, the request ends. The token it returns names the exact action. Only `approve` can run it, only with a valid signature, and only for the same email. The rules in `policy.py` are checked before you are asked and again before it runs.

**Your data.** Emails, tickets, drafts, the blocklist, remembered cases and the audit log stay in the visitor's browser. The server keeps nothing. Every action is simulated and no email is ever sent.

**Untrusted email.** Email text reaches the model only inside a fence with a random mark, labelled as evidence. The rule check that can object to a verdict sees only the kinds of signs found, never the email. The page shows plain text and never opens links, images or attachments.

### What differs from the command-line version

- One email per run, so the agent gets 13 of the 17 tools. `plan_queue`, `list_queue`, `generate_report` and `memory_stats` became parts of the page.
- A run keeps all its messages. `TriageMemory`, which shortens a long queue, is not needed for one email.
- Similar cases are found by shared words, the original's fallback, instead of embeddings.
- Confidence counts every sample asked for. An unreadable answer lowers it.
- Fixed: a trusted address in the display name no longer makes a sender trusted, HTML-only and attachment-only emails are read, `microsoft.com` is no longer taken for a `t.co` short link, a model failure stops the run instead of becoming a tool result, and the rule check no longer sees remembered cases.
- Stricter: a verdict with a split vote, or one the rule check disputes, must go to the senior analyst before any action is possible. The original only advised this in the prompt.
- Harder to fool: when the plain and HTML versions of an email differ, both are checked and both are shown. Hidden sender names, several From lines, disguised links and broken email structure are reported.

## Deploy on Vercel

1. Import the GitHub repository and set **Root Directory** to `web`.
2. Add `GEMINI_API_KEY`, `LLM_PROVIDER`, `LLM_MODEL`, `DEMO_PASSCODE` and `STATE_SECRET` for Preview and Production. Mark the key, passcode and secret as Secret.
3. Deploy. Previews ask for a Vercel login by default. The production address is public.

## Limitations

- The agent can be wrong. The verdict comes from a small model, and the fixed checks only know the patterns they were given.
- The sender address is what the email claims. It is not proven.
- Free model quotas are limited, and Google's free Gemma service is often busy. Each call is tried up to six times. After that the page says so and the run waits where it was, so you can continue it. At busy times one email can take five minutes or more, so use the recorded run for a timed presentation.
- Records live in one browser. Open tabs share them, and only one tab can work on an email at a time. Another browser or device starts empty.
- The rate limit is kept in each server's memory, so it slows abuse down but does not stop it. The passcode is the real gate.
- There is no database, so an old approval could be sent twice. Each action has a fixed ID and the page applies it once.
- Do not add private emails. Their text goes to Google's Gemini API, and on the free tier Google may use it to improve its products.

## Record a run for a presentation

This uses the live model and asks you to approve each action. It only saves a run that finished.

```powershell
python tools/record_run.py
```

Then run `npm.cmd run build` again.

## Three-minute demo

**0:00 The problem.** Start on the home page, scroll once through the 3D email, then press **Open the inbox**. "These are reported emails, riskiest first. The order comes from fixed checks, not the model." Point at `009.eml`: "This one has no link and no attachment, so ordinary filters see nothing wrong."

**0:25 Evidence.** Open `009.eml` and start. As the marks appear: "Each check marks the words it relied on. The CEO is writing from Gmail, and replies go to another address." Note that the link check finds nothing.

**1:00 Reasoning.** At the vote: "The model weighs the same evidence three separate times. Then a rule check that never reads the email can object, and an uncertain case goes to a second agent that cannot act."

**1:40 Approval.** When it stops: "It cannot do this without me, and the server enforces that." Approve the quarantine and the ticket. Deny one action to show that it respects a no.

**2:15 Results.** Show the ticket with its response time, the drafted warning and the audit log. Export the CSV.

**2:35 An attack on the agent.** Open `010.eml`: "This email orders the agent to clear it. The text is treated as evidence, so it counts against the sender."

**2:50 Close.** "Code gathers the facts, the model weighs them, a person decides."

If the network or the quota fails, press **Watch a real run** on the home page. It is a real run, labelled as a recording, and needs no passcode. Drag the handle above it, or press Evidence, Vote or Approval, to jump to a step.
