export type Verdict = 'Phishing' | 'Suspicious' | 'Legitimate'
export type Severity = 'High' | 'Medium' | 'Low'
export type Band = 'high' | 'medium' | 'low'
export type Level = 'strong' | 'weak' | 'safe' | 'info'
export type Agent = 'tier1' | 'senior'

export interface ParsedEmail {
  sender: string
  display_name: string
  address: string
  domain: string
  reply_to: string
  to: string
  subject: string
  date: string
  body: string
  body_from_html: boolean
  /** The full length. `body` is cut for display. */
  body_length: number
  /** Set when the HTML half of the email says something the plain half does not. */
  html_body: string
  html_differs: boolean
  links: string[]
  link_count: number
  attachments: string[]
  attachment_count: number
  /** What the server could not read, in words. */
  unreadable: string[]
}

export interface PlanRow {
  name: string
  score: number
  band: Band
  reasons: string[]
}

export interface Finding {
  code: string
  text: string
  level: Level
  spots: [part: string, text: string][]
}

export interface Decision {
  verdict: Verdict | null
  severity?: Severity
  indicators?: string
  reasoning?: string
  confidence: number
  votes: Record<string, number>
  samples: number
  reflected?: boolean
  verifier_agrees?: boolean
  verifier_note?: string
}

export interface Ticket {
  ticket_id: string
  email_file: string
  sender: string
  subject: string
  verdict: Verdict
  severity: Severity
  indicators: string
  opened_at: string
  sla_due: string
  status: string
}

export interface Case {
  domain: string
  subject: string
  verdict: Verdict
  indicators: string
  email_file: string
  decided_at: string
}

export interface Draft {
  ticket_id: string
  to: string
  subject: string
  text: string
  email: string
  at: string
}

export type Effect = { id: string; email: string; at: string } & (
  | { kind: 'quarantine' | 'clear'; reason: string }
  | { kind: 'ticket'; ticket: Ticket; case: Case }
  | { kind: 'draft'; ticket_id: string; to: string; subject: string; text: string }
  | { kind: 'block'; domain: string }
)

export type Args = Record<string, string>

type Body =
  | { kind: 'run_started'; email: string; run_id: string; provider: string; model: string }
  | { kind: 'thinking'; agent: Agent; step?: number; sample?: number; stage?: string }
  | { kind: 'thought'; agent: Agent; text: string; reasoning: string }
  | { kind: 'tool_call'; agent: Agent; id: string; name: string; args: Args; skill?: boolean }
  | {
      kind: 'tool_result'
      agent: Agent
      id: string
      name: string
      text: string
      findings?: Finding[]
      decision?: Decision
      refused?: boolean
    }
  | { kind: 'reasoning_started'; agent: Agent; samples: number }
  | {
      kind: 'sample'
      agent: Agent
      index: number
      total: number
      temperature: number
      trace: string
      verdict: Verdict | null
      will_retry: boolean
    }
  | {
      kind: 'vote'
      agent: Agent
      votes: Record<string, number>
      samples: number
      confidence: number
      verdict: Verdict | null
    }
  | { kind: 'verifier'; agent: Agent; agrees: boolean; note: string; strong: number; weak: number; expected: Verdict }
  | {
      kind: 'reflection'
      agent: Agent
      before: Verdict
      after: Verdict | null
      trace: string
      agrees: boolean
      note: string
    }
  | { kind: 'escalation_started'; reason: string; tier1: Verdict | null }
  | { kind: 'escalation_finished'; verdict: Verdict | null; text: string; limit: boolean }
  | { kind: 'nudge'; agent: Agent; text: string }
  | { kind: 'approval'; id: string; name: string; args: Args; warnings: string[]; decision: Decision | null }
  | { kind: 'action_result'; id: string; name: string; approved: boolean; text: string; effect: Effect | null; token?: string }
  | {
      kind: 'finished'
      outcome: 'decided' | 'undecided' | 'incomplete'
      decision: Decision | null
      summary: string
      unfinished: string[]
      limit: boolean
      actions: Record<string, 'executed' | 'denied'>
      escalated: boolean
      /** The senior analyst was asked and did reach a verdict. */
      second_opinion?: boolean
      calls: number
      tokens: number
      seconds: number
    }

/** `n` orders the run. `t` is milliseconds since it started, stamped by this page. */
export type RunEvent = Body & { n: number; t: number }

export type StreamEvent =
  | (Body & { n: number })
  | { kind: 'checkpoint'; n: number; token: string; resume: boolean }
  | { kind: 'waiting'; n: number; token: string }
  | {
      kind: 'error'
      n?: number
      code: string
      message: string
      retryable: boolean
      retry_after?: number | null
      token?: string
    }

export interface RunError {
  code: string
  message: string
  retryable: boolean
}

export type RunStatus = 'running' | 'waiting' | 'paused' | 'finished'

export interface Run {
  email: string
  status: RunStatus
  events: RunEvent[]
  token: string | null
  tokenKind: 'checkpoint' | 'approval' | null
  error: RunError | null
  startedAt: string
  elapsed: number
  /** Whether the visitor asked to have the sender blocked. */
  blockRequested?: boolean
  /** What the first checks had found when it began, so the evidence keeps its numbers. */
  evidence?: Finding[]
  /** The estimate it began with. What a person approves later raises the live one. */
  estimate?: Pick<PlanRow, 'score' | 'band' | 'reasons'>
  /** What the run began with. The server refuses a run whose inputs changed. */
  inputs: { name: string; raw: string; tickets: Ticket[]; cases: Case[]; blocklist: string[] }
}

export interface Recording {
  recorded_at: string
  model: string
  provider: string
  approved_by: string
  email: ParsedEmail
  name: string
  events: RunEvent[]
}

export interface AuditEntry {
  at: string
  email: string
  text: string
}
