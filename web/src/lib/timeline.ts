import type { Agent, Args, Decision, Finding, RunEvent, Verdict } from './types'

/** Adds an event. Anything numbered the same or later was cut off by a failure and is being redone. */
export function addEvent(events: RunEvent[], next: RunEvent): RunEvent[] {
  const keep = events.length && events[events.length - 1].n >= next.n ? events.filter((e) => e.n < next.n) : events
  return [...keep, next]
}

export interface ToolItem {
  type: 'tool'
  key: string
  agent: Agent
  name: string
  args: Args
  skill: boolean
  result: string | null
  refused: boolean
  findings: Finding[]
  why: string
  reasoning: string
}

export interface Sample {
  verdict: Verdict | null
  trace: string
  temperature: number
}

export interface VoteItem {
  type: 'vote'
  key: string
  agent: Agent
  total: number
  samples: Sample[]
  tally: { votes: Record<string, number>; confidence: number; verdict: Verdict | null } | null
  verifier: { agrees: boolean; note: string; strong: number; weak: number; expected: Verdict } | null
  reflection: { before: Verdict; after: Verdict | null; trace: string; agrees: boolean; note: string } | null
  decision: Decision | null
}

export interface EscalationItem {
  type: 'escalation'
  key: string
  reason: string
  tier1: Verdict | null
  items: Item[]
  done: { verdict: Verdict | null; text: string } | null
}

export type Item =
  | ToolItem
  | VoteItem
  | EscalationItem
  | { type: 'action'; key: string; name: string; args: Args; warnings: string[]; approved: boolean | null }
  | { type: 'nudge'; key: string; text: string }

export interface Finish {
  outcome: 'decided' | 'undecided' | 'incomplete'
  summary: string
  unfinished: string[]
  decision: Decision | null
  escalated: boolean
  second_opinion?: boolean
  actions: Record<string, 'executed' | 'denied'>
  calls: number
  seconds: number
  limit: boolean
}

export interface View {
  items: Item[]
  thinking: { agent: Agent; text: string } | null
  decision: Decision | null
  finished: Finish | null
  model: string
}

/** Turns the flat list of events into what the timeline shows. */
export function buildView(events: RunEvent[]): View {
  const items: Item[] = []
  const view: View = { items, thinking: null, decision: null, finished: null, model: '' }
  let senior: EscalationItem | null = null
  let said = { text: '', reasoning: '' }

  const list = () => (senior ? senior.items : items)
  const lastOf = <T extends Item['type']>(type: T) =>
    list().findLast((i): i is Extract<Item, { type: T }> => i.type === type)

  for (const e of events) {
    view.thinking = null
    const key = String(e.n)
    switch (e.kind) {
      case 'run_started':
        view.model = e.model
        break
      case 'thinking':
        view.thinking = {
          agent: e.agent,
          text:
            e.stage === 'reflecting'
              ? 'Reconsidering after the objection'
              : e.sample
                ? `Weighing the evidence, sample ${e.sample}`
                : 'Choosing the next step',
        }
        break
      case 'thought':
        said = { text: e.text, reasoning: e.reasoning }
        break
      case 'tool_call':
        // Deciding, escalating and acting each have their own block.
        if (!['decide_verdict', 'escalate_to_senior'].includes(e.name)) {
          list().push({
            type: 'tool',
            key,
            agent: e.agent,
            name: e.name,
            args: e.args,
            skill: !!e.skill,
            result: null,
            refused: false,
            findings: [],
            why: said.text,
            reasoning: said.reasoning,
          })
        }
        said = { text: '', reasoning: '' }
        break
      case 'tool_result': {
        const tool = lastOf('tool')
        if (tool && tool.name === e.name && tool.result === null) {
          tool.result = e.text
          tool.refused = !!e.refused
          tool.findings = e.findings ?? []
        }
        if (e.decision) {
          const vote = lastOf('vote')
          if (vote) vote.decision = e.decision
          if (e.decision.verdict) view.decision = e.decision
        }
        break
      }
      case 'reasoning_started':
        list().push({
          type: 'vote',
          key,
          agent: e.agent,
          total: e.samples,
          samples: [],
          tally: null,
          verifier: null,
          reflection: null,
          decision: null,
        })
        break
      case 'sample':
        if (!e.will_retry) lastOf('vote')?.samples.push({ verdict: e.verdict, trace: e.trace, temperature: e.temperature })
        break
      case 'vote': {
        const vote = lastOf('vote')
        if (vote) vote.tally = { votes: e.votes, confidence: e.confidence, verdict: e.verdict }
        break
      }
      case 'verifier': {
        const vote = lastOf('vote')
        if (vote) vote.verifier = e
        break
      }
      case 'reflection': {
        const vote = lastOf('vote')
        if (vote) vote.reflection = e
        break
      }
      case 'escalation_started':
        senior = { type: 'escalation', key, reason: e.reason, tier1: e.tier1, items: [], done: null }
        items.push(senior)
        break
      case 'escalation_finished':
        if (senior) senior.done = { verdict: e.verdict, text: e.text }
        senior = null
        break
      case 'nudge':
        list().push({ type: 'nudge', key, text: e.text })
        break
      case 'approval': {
        // The request and its answer are one block, so the bare tool line goes.
        if (items.at(-1)?.type === 'tool') items.pop()
        items.push({ type: 'action', key, name: e.name, args: e.args, warnings: e.warnings, approved: null })
        break
      }
      case 'action_result': {
        const action = lastOf('action')
        if (action) action.approved = e.approved
        break
      }
      case 'finished':
        view.finished = e
        break
    }
  }
  return view
}

/** Every finding so far, strongest first, for marking the email. */
export function collectFindings(events: RunEvent[]): Finding[] {
  const seen = new Map<string, Finding>()
  for (const e of events) {
    if (e.kind === 'tool_result') for (const f of e.findings ?? []) seen.set(f.code + f.text, f)
  }
  const rank = { strong: 0, weak: 1, info: 2, safe: 3 }
  return [...seen.values()].sort((a, b) => rank[a.level] - rank[b.level])
}

export interface Piece {
  text: string
  level?: 'strong' | 'weak' | 'info'
  why?: string
}

/** Splits a piece of email text at the words the findings point to. Text in, text out, never markup. */
/** The checks find these inside longer words too, such as "mypassword". */
const ANYWHERE = new Set(['password', 'credential', 'card number'])

/** Marks what the checks found. With `words`, a mark must start where a word starts, as it does in the checks. */
export function markText(
  text: string,
  spots: { find: string; level: 'strong' | 'weak' | 'info'; why: string; words?: boolean }[],
): Piece[] {
  const taken: { from: number; to: number; level: 'strong' | 'weak' | 'info'; why: string }[] = []
  for (const spot of spots) {
    // The checks read wrapped lines as one, and curly apostrophes as straight ones.
    const parts = spot.find.trim().split(/\s+/)
    if (!parts[0]) continue
    const phrase = parts.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll("'", "['\u2019]")).join('\\s+')
    const find = spot.find.toLowerCase()
    const start = spot.words && !ANYWHERE.has(find) ? '(?<![\\p{L}\\p{N}_])' : ''
    const end = spot.words && find === 'otp' ? '(?![\\p{L}\\p{N}_])' : ''
    for (const found of text.matchAll(new RegExp(start + phrase + end, 'giu'))) {
      const from = found.index
      const to = from + found[0].length
      if (!taken.some((t) => from < t.to && to > t.from)) taken.push({ from, to, level: spot.level, why: spot.why })
    }
  }
  taken.sort((a, b) => a.from - b.from)
  const pieces: Piece[] = []
  let at = 0
  for (const t of taken) {
    if (t.from > at) pieces.push({ text: text.slice(at, t.from) })
    pieces.push({ text: text.slice(t.from, t.to), level: t.level, why: t.why })
    at = t.to
  }
  if (at < text.length) pieces.push({ text: text.slice(at) })
  return pieces
}
