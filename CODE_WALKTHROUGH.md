# PhishGuard Code Walkthrough

Written to be read in order while the code is open. Each section says what the
file does, which course module it comes from, and the one line to say about it.

---

## The shape of the system

```
run_phishguard.py          sets everything up and starts the agent
      │
      ├── TinyAgent/agent.py        the loop: think, act, observe, repeat
      │        ├── llm.py           the only file that calls the model
      │        ├── memory.py        working memory, the conversation
      │        ├── long_term_memory.py   decided cases, kept on disk
      │        ├── reasoning.py     Chain-of-Thought, voting, verifier
      │        ├── tools.py         Python functions turned into tools
      │        ├── planning.py      the ReAct method and the step limit
      │        └── trajectory.py    the audit trail
      │
      └── phish_tools.py            the 14 checks and actions on real files
```

One sentence for the whole thing:

> The model decides what to do next, the tools do it, memory carries what was
> learned, and the loop repeats until the queue is clear.

---

## 1. `llm.py` - talking to the model (Module 2)

The only file in the project that makes a network call.

| Part | What it does |
|---|---|
| `Response` dataclass | Unpacks the model's reply into four fields: content, reasoning, tool_call, metadata |
| `LLM.generate()` | Builds the JSON body, POSTs it to Ollama, parses the reply |

Key lines to point at:

```python
body = {"model": self.model, "messages": messages}
if tools:
    body["tools"] = tools              # the schemas the model may call
if not self.think:
    body["reasoning_effort"] = "none"  # thinking off, for comparison runs
```

**Say:** "Everything else in the project reads a `Response` object. Nothing else
touches HTTP or JSON, so changing model means changing one string."

---

## 2. `tools.py` - turning Python into tools (Module 5)

Three classes, each a step up from the one before.

| Class | How the model is told about tools | How it asks for one |
|---|---|---|
| `Tools` | The tool list is written into the system prompt | It replies with JSON it was told to produce |
| `NativeTools` | Schemas go in the API request | The API returns a structured `tool_call` field |
| `Skills` | Same as native, plus playbooks loaded on demand | Activating a skill returns instructions, not an action |

### `tool_to_schema()`

Reads a function's signature and docstring with `inspect` and builds the JSON
schema. That is why every tool has a careful docstring: **the docstring is the
interface the model sees**, and there is no second list of definitions to keep
in step.

```python
properties[name] = {"type": TYPE_MAP.get(parameter.annotation, "string")}
if parameter.default is inspect.Parameter.empty:
    required.append(name)          # no default means the model must supply it
```

### `execute()` - four gates

```python
if name in self.registry and name in self.requires_approval and not self.auto_approve:
    answer = input("Allow? [y/N] ")
```

**Say:** "Four gates: is it a real tool, does it need approval, does it run
cleanly, and record it. Notice what the model never does: it never runs code.
It names a tool and supplies arguments, and this method decides whether that
happens."

An unknown tool name and a failed call both come back as **text**, not an
exception, so the agent reads the problem and corrects itself instead of the
run dying.

### Prompt-based versus native

Run `--prompt-tools` to see the difference. Prompt-based puts this in the
system prompt:

```
# Tools
`check_sender`: Check the sender domain against the allowlist...
To use a tool, respond with JSON: {"tool": "name", "kwargs": {"param": "value"}}
```

and then parses JSON out of the model's text. Native sends 15 schemas in the
request and gets back a structured field.

**Say:** "Both do the same work. Seeing the prompt version makes clear what
native tool calling is doing for free. It also means a model with no tool
training, like Gemma 3, can still use tools."

### `Skills` - progressive disclosure

A tool **does** something. A skill **tells the agent how** to do something.

```python
def skill() -> str:
    return instructions        # closure: the body arrives only on activation
skill.__doc__ = f"Activate this skill... Use it when: {description}"
```

Only the name and one-line description are visible by default. The full
playbook, 2,766 characters for the BEC one, arrives only when the agent
activates it.

**Say:** "Three playbooks pasted into the system prompt would cost 1,200 words
of context on every call, most of it irrelevant to the email in hand. This way
the agent pays only for the one it needs."

## 3. `agent.py` - the loop (Modules 1 and 6)

```python
for _ in range(max_steps):          # the safety brake
    result = self._step()
    if result is not None:
        return result
```

And one step:

```python
response = self.llm.generate(self.memory.get_messages(), tools=self.tools.schemas)
self.memory.add("assistant", response.content, tool_call=response.tool_call)
if self.tools.is_done(response):    # no tool call means finished
    return response.content
return self._execute_action(response)
```

**Say:** "A chatbot calls the model once. An agent calls it repeatedly until it
decides it is finished. The stopping rule is simply: did it ask for a tool, or
did it answer."

---

## 4. `reasoning.py` - thinking before acting (Module 3)

Exposed to the agent as one tool, `decide_verdict`. Three stages.

| Stage | Code | Why |
|---|---|---|
| Chain-of-Thought | `COT_PROMPT` | Four steps: sender, links, wording, then weigh them |
| Self-consistency | `decide()`, the sampling loop | Ask 3 times, majority wins, agreement becomes confidence |
| Verifier + reflection | `Verifier.check()`, then `if objection and self.reflect` | Rules check the verdict against the evidence; the model reconsiders once if they disagree |

The line worth explaining:

```python
temperature = 0.0 if i == 0 or self.samples == 1 else self.temperature
```

**Say:** "The first sample is greedy, meaning it always takes the most likely
next token, so it is the model's single most confident answer and it is
repeatable. The other two run hotter so they can differ. Three identical
answers would make the vote meaningless."

And the tie-break:

```python
winner, count = max(votes.items(), key=lambda kv: (kv[1], severity_rank[kv[0]]))
```

**Say:** "On a tie it takes the more severe verdict, because missing a phishing
email costs more than quarantining a good one, and the second mistake takes
seconds to undo."

---

## 5. `memory.py` - working memory (Module 4)

The LLM is stateless (Figure 4-1). It remembers nothing between calls. So
"memory" is just the list of messages that gets resent every time.

Four classes, in the order the course builds them:

| Class | Strategy | Cost |
|---|---|---|
| `Memory` | Keep everything | Context grows without limit (Figure 4-9) |
| `TrimmingMemory` | Keep system + last N | Anything older is gone (Figure 4-10) |
| `SummarizationMemory` | LLM compresses old turns | One extra model call per turn (Figure 4-11) |
| `TriageMemory` | Full detail on the current email, one line per finished one | The one PhishGuard uses |

`TriageMemory` is the interesting one. Point at `_rebuild()`:

```python
self.messages = self._system + summary_block + self._working[-self.keep:]
```

**Say:** "Three layers. Instructions at the top, compressed history in the
middle, live work at the bottom. That ordering is deliberate: models attend
best to the start and end of the context and worst to the middle, the
lost-in-the-middle effect, so the compressed history goes where weak attention
costs least."

Then the close detection:

```python
if self._tool_name(message) in self.CLOSING_TOOLS:   # open_ticket
    self._pending_close = True
```

**Say:** "Opening a ticket means that email is decided, so everything about it
collapses into one summary line. Measured: 64 percent fewer tokens in context
over four emails."

---

## 6. `long_term_memory.py` - memory that survives the run (Module 4)

Working memory dies with the process. This is what a real analyst carries
between shifts: "we saw this campaign on Tuesday".

### `CaseMemory.remember()` - writing

Called automatically from `open_ticket`, because that is the moment the verdict
is final. One case is one atomic note: a single email, a single verdict
(Figure 4-22, the Zettelkasten idea). The embedding is computed once at write
time so recall only has to embed the query.

### `CaseMemory.recall()` - reading

This is the retrieval half of RAG (Figure 4-15):

```python
query_vector = self.embedding_model.embed(query)   # 1. embed the query
for case in self.cases:
    score = cosine(query_vector, case["embedding"]) # 2. score every case
    if score >= self.threshold:                     # 3. drop weak matches
        scored.append((score, case))
scored.sort(reverse=True)                           # 4. keep the closest k
```

**Say about the threshold:** "Without it the agent always gets its three least
irrelevant cases, even when nothing genuinely matches. A weak match has to
count as no match."

### The two similarity measures

| Function | How it compares | When used |
|---|---|---|
| `cosine()` | Angle between two embedding vectors. Catches meaning, so "invoice" matches "bill" | When `embeddinggemma` is pulled |
| `overlap()` | Jaccard: shared words over total words. Exact words only | Fallback when it is not |

**Say:** "Cosine measures the angle, not the distance, so a long email and a
short one about the same thing still score as similar. The fallback matters
because the project has to run with only the one model pulled: retrieval
degrades instead of breaking."

---

## 7. `phish_tools.py` - the actual work

14 tools. The ones to show:

| Tool | Type | Note |
|---|---|---|
| `check_sender` | check | Lookalike detection via edit distance against the allowlist |
| `check_identity` | check | Display name spoofing, Reply-To mismatch, financial asks. Catches BEC |
| `check_links` | check | Shorteners, raw IPs, risky attachments, urgency wording |
| `recall_similar_cases` | memory | Reads long-term memory before deciding |
| `decide_verdict` | reasoning | Builds the evidence block, including recalled cases, and calls the reasoning engine |
| `open_ticket` | action | Writes the ticket **and** stores the case in memory |

The lookalike check is worth showing because it is pure Python, not the model:

```python
for trusted in allow:
    distance = _similar(domain, trusted)
    if 0 < distance <= 2:
        findings.append(f"domain closely resembles the trusted domain {trusted}")
```

**Say:** "`micros0ft.com` is edit distance 1 from `microsoft.com`. The model
never has to recall which domains are real, the code measures it."

And in `decide_verdict`, where memory enters the reasoning:

```python
if precedent:
    evidence += f"\n\nLong-term memory:\n{precedent}"
```

**Say:** "Recalled cases become part of the evidence, so the reasoning step
judges this email alongside what similar emails turned out to be."

---

## 8. The measured result

From the test run, the same campaign seen twice:

| Email | Memory state | Confidence |
|---|---|---|
| 001.eml, first PayPal | Nothing recalled | 0.67, samples split 2 to 1 |
| 007.eml, second PayPal, different domain | Recalled 001 at similarity 0.36 | 1.0, all 3 samples agreed |

Then the process was stopped and restarted. The second run began with both
cases already in memory and recalled them when triaging again.

**Say:** "That is the whole argument for memory in one line. Same indicators,
but the second time the agent had seen the campaign before, and the decision
went from split to unanimous."

---

## 9. `planning.py` and `multi_agent.py` - planning and escalation (Module 6)

### `PlanFirst`: two phases instead of one

```python
PHASE 1, PLAN.  Your first action, before anything else, is to call `plan_queue`.
PHASE 2, EXECUTE. Work the agenda in the order it gives, highest priority first.
```

**Say:** "Plain ReAct is reactive. It decides the next step from what it just saw,
which is fine for one email and poor for a queue, because it takes them in folder
order. PlanFirst makes the agent survey everything first and commit to an order."

Why it matters, and this is the line to use: **a run can end early.** Step limit,
crash, end of shift. Folder order means the dangerous email might be the one you
never reached. Worst-first means whatever got done was the part that mattered.

Point at `plan_queue` in phish_tools.py. The scoring is deterministic Python, no
model call:

```python
for phrase, weight in PRIORITY_WEIGHTS.items():
    if phrase in evidence:
        score += weight
```

**Say:** "Asking the model to invent a priority order from file names would be
guessing dressed up as planning. The order comes from measured indicators."

### `SeniorAnalyst`: a second agent, deliberately crippled

The design decision worth defending:

```python
tools = Skills(requires_approval=[], auto_approve=True)
for func in self.read_only_tools:        # checks and reasoning only
    tools.add_tool(func.__name__, func)
```

**Say:** "The senior analyst cannot act. It has the checking tools and the
playbooks and none of the tools that move a file or write a ticket. It returns an
opinion and the triage agent carries it out. Judgement and action stay separate,
and the approval gate stays in one place."

And why a fresh agent each time:

```python
agent = TinyAgent(..., memory=Memory(), ...)    # empty memory, every time
```

**Say:** "It must not inherit the reasoning that produced the uncertain verdict,
or it would be anchored to it before it starts."

The sample bump, with the restore in a `finally`:

```python
previous_samples = getattr(self.reasoner, "samples", None)
if self.reasoner is not None:
    self.reasoner.samples = self.samples      # 3 -> 5 for this review
```

**Say:** "Without this the senior would silently reason at tier 1's settings,
which is most of the point of escalating."

### The measured result

| Agent | Samples | Verdict | Confidence |
|---|---|---|---|
| Tier 1 | 3 | Legitimate | 0.33, split 1-1-1 |
| Senior analyst | 5 | Phishing | 1.0, unanimous |

**Say:** "Tier 1 alone would have cleared a phishing email. It knew it was
uncertain, escalated, and the second agent caught it."

---

## 10. What Module 5 added, measured

The BEC email, 009.eml, is the test. It has no link, no attachment and no
lookalike domain.

| Check | What it returns on 009.eml |
|---|---|
| `check_links` | "No link, attachment or wording indicators found" |
| `check_sender` | "gmail.com: not on any list, unknown sender, medium risk" |
| `check_identity` (new) | Free mail account posing as an executive; Reply-To points to another domain; asks for a wire transfer; pressure plus secrecy |

**Say:** "With only the Assignment 4 tools this email reads as clean and gets
cleared. The attack carries no link, so a link checker cannot see it. The new
tool looks at who is asking and for what, the skill tells the agent how to
weigh that, and the verdict comes out Phishing with confidence 1.0 and the
verifier agreeing."

---

## Likely questions

| Question | Answer |
|---|---|
| Why store at `open_ticket` and not let the model decide when to save? | Because the model would sometimes forget. The verdict is final at that point, so the save is automatic |
| What if the recalled case was wrong? | It is evidence, not proof. The system prompt says the email must still be judged on its own indicators, and a wrong case can be removed from `case_memory.json` |
| Why not keep the whole conversation? | The context window is finite (Figure 4-7). Twenty emails at eight messages each is 160 messages resent on every call, most about finished work |
| Why both embeddings and word overlap? | So the project runs with only one model pulled. Embeddings are better, overlap is enough for campaigns that reuse wording |
| Is this RAG? | Yes, but retrieving from the agent's own history rather than a document collection |
| Where is memory NOT used? | The verifier never sees it. Its rules apply to this email's indicators only, so memory cannot talk the checker into agreeing |
| Why are skills not just part of the system prompt? | Progressive disclosure. Every playbook in the prompt costs context on every call, most of it irrelevant to the email in hand |
| What stops the model inventing a tool? | `execute()` checks the registry and returns the real tool names, so the next step can be right |
| Why keep the prompt-based path if native works? | It shows what native tool calling does for free, and it is the only way a model without tool training can use tools |
| Is a skill a tool? | To the agent, yes: it is called the same way. The difference is that what comes back is instructions rather than an action |
| Why not just give tier 1 more samples? | More samples from the same agent with the same prompt mostly produce more of the same answer. The senior looks at it differently, not merely longer |
| Is multi-agent not overkill here? | It runs only on escalation, so it costs nothing on the clear cases. One agent doing everything is usually right, and this is the specific case where it is not |
| What stops the plan being wrong? | It only sets the order. Every email still gets the full checks, and the prompt tells the agent to say so if the evidence contradicts the plan |
