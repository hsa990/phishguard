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

/** Every finding so far, in the order the checks reported them. A number once given never changes. */
export function collectFindings(events: RunEvent[]): Finding[] {
  const seen = new Map<string, Finding>()
  for (const e of events) {
    if (e.kind === 'tool_result') for (const f of e.findings ?? []) seen.set(f.code + f.text, f)
  }
  return [...seen.values()]
}

export interface Stage {
  title: string
  /** 'stopped' is a stage the run ended in before it was complete. */
  state: 'todo' | 'now' | 'done' | 'skipped' | 'stopped'
  note: string
}

/** Where the investigation stands. Each stage is read from the run's own events, so nothing here is a guess. */
export function stages(view: View): Stage[] {
  const { items, finished } = view
  const all = items.flatMap((i) => (i.type === 'escalation' ? [] : [i]))
  const checks = all.filter((i): i is ToolItem => i.type === 'tool' && !i.refused && !i.skill && i.result !== null)
  const vote = all.findLast((i): i is VoteItem => i.type === 'vote')
  const senior = items.findLast((i): i is EscalationItem => i.type === 'escalation')
  const actions = items.filter((i) => i.type === 'action')
  const found = new Set(checks.flatMap((c) => c.findings.filter((f) => f.level === 'strong').map((f) => f.code + f.text)))
  const top = vote?.tally?.verdict ? (vote.tally.votes[vote.tally.verdict] ?? 0) : 0
  const { verifier = null, reflection = null } = vote ?? {}

  const list: Stage[] = [
    {
      title: 'Evidence',
      state: vote ? 'done' : items.length || view.thinking ? 'now' : 'todo',
      note: found.size ? `${found.size} strong` : checks.length ? `${checks.length} read` : '',
    },
    {
      title: 'Vote',
      state: vote?.tally ? 'done' : vote ? 'now' : 'todo',
      note: vote?.tally ? (top ? `${top} of ${vote.total}` : 'No result') : vote ? `${vote.samples.length} of ${vote.total} in` : '',
    },
    {
      title: 'Rule check',
      state: verifier ? 'done' : 'todo',
      note: verifier ? (verifier.agrees ? 'Agrees' : 'Objects') : '',
    },
    {
      title: 'Second look',
      state: reflection ? 'done' : verifier && !verifier.agrees && view.thinking ? 'now' : verifier?.agrees ? 'skipped' : 'todo',
      note: reflection ? (reflection.after && reflection.after !== reflection.before ? 'Changed' : 'Kept') : '',
    },
    {
      title: 'Senior',
      state: senior?.done ? 'done' : senior ? 'now' : 'todo',
      note: senior?.done ? (senior.done.verdict ?? 'No verdict') : '',
    },
    {
      title: 'Approval',
      state: actions.length ? (finished && !finished.unfinished.length ? 'done' : 'now') : 'todo',
      note: actions.some((a) => a.approved === null) ? 'Your turn' : actions.length ? `${actions.length} answered` : '',
    },
  ]
  // A stage the run went past was not needed. After a run that ended early, the later ones were only not reached.
  const reached = list.findLastIndex((s) => s.state !== 'todo')
  const last = finished?.outcome === 'decided' ? list.length : reached
  const current = list.findLastIndex((s) => s.state === 'now')
  return list.map((s, i) => {
    if (s.state === 'skipped') return { ...s, note: 'Not needed' }
    if (s.state === 'todo') return i < last ? { ...s, state: 'skipped', note: 'Not needed' } : { ...s, note: finished ? 'Not reached' : '' }
    if (s.state !== 'now') return s
    return { ...s, state: finished ? 'stopped' : i === current ? 'now' : 'done' }
  })
}

const starts = new WeakMap<RunEvent[], { at: number; title: string }[]>()

/** After how many events each stage begins, for the marks on the player. Worked out once for a recording. */
export function stageStarts(events: RunEvent[]): { at: number; title: string }[] {
  let list = starts.get(events)
  if (!list) {
    list = []
    for (let i = 1; i <= events.length; i++) {
      const now = stages(buildView(events.slice(0, i))).find((s) => s.state === 'now')
      if (now && !list.some((s) => s.title === now.title)) list.push({ at: i, title: now.title })
    }
    starts.set(events, list)
  }
  return list
}
