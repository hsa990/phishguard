import { ApiError, hasPasscode, postJson, postStream } from './api'
import {
  addEvent,
  applyEffect,
  getState,
  log,
  onOtherTab,
  ownRuns,
  patchRun,
  RUN_LOCK,
  type Saved,
  setState,
  settleRuns,
} from './store'
import type { Finding, ParsedEmail, PlanRow, Run, RunError, StreamEvent } from './types'

/** Runs live here, not in a component, so moving between screens never stops one. */
interface Job {
  controller: AbortController
  elapsed: () => number
  unlock: () => void
}
const active = new Map<string, Job>()

const LOST: RunError = { code: 'connection', message: 'The connection dropped.', retryable: true }

/** After these, the saved state is of no use to the server, so the only way on is a new run. */
const DEAD = new Set(['bad_state', 'expired', 'changed', 'too_long', 'nothing_pending', 'bad_request', 'too_large', 'failed'])

const MAX_PLAN_BYTES = 3_300_000 // the server stops at 3,500,000

function planBody(s: Saved, extra: Record<string, string> = {}) {
  const emails = Object.fromEntries(Object.entries(s.emails).map(([name, mail]) => [name, mail.raw]))
  return { emails: { ...emails, ...extra }, cases: s.cases, blocklist: s.blocklist }
}

/** Whether the inbox could still be sorted with this email added. Counted as it would be sent. */
export function hasRoomFor(raw: string): boolean {
  return new Blob([JSON.stringify(planBody(getState(), { 'new.eml': raw }))]).size <= MAX_PLAN_BYTES
}

let planTicket = 0

export async function refreshPlan(): Promise<void> {
  const ticket = ++planTicket
  setState((s) => ({ plan: { ...s.plan, status: s.plan.status === 'ready' ? 'ready' : 'loading' } }))
  try {
    const reply = await postJson<{
      plan: PlanRow[]
      emails: Record<string, ParsedEmail>
      findings?: Record<string, Finding[]>
    }>('plan', planBody(getState()))
    if (ticket !== planTicket) return
    setState(() => ({ plan: { status: 'ready', rows: reply.plan, parsed: reply.emails, findings: reply.findings ?? {}, message: '' } }))
  } catch (e) {
    if (ticket !== planTicket) return
    const message = e instanceof ApiError ? e.message : 'The inbox could not be sorted.'
    setState((s) => ({ plan: { ...s.plan, status: 'error', message } }))
  }
}

/** Where a run stands after a failure, and what it can still do. */
export function afterFailure(run: Pick<Run, 'tokenKind'>, error: RunError, token?: string): Partial<Run> {
  if (DEAD.has(error.code)) return { status: 'paused', token: null, tokenKind: null, error: { ...error, retryable: false } }
  if (token) return { status: 'paused', token, tokenKind: 'checkpoint', error }
  // An answer that never took effect is still waiting to be given.
  return { status: run.tokenKind === 'approval' ? 'waiting' : 'paused', error }
}

/** What one event changes. An action, its effect and the token that follows it are saved together or not at all. */
export function applyEvent(s: Saved, email: string, e: StreamEvent, elapsed: number): Partial<Saved> {
  const run = s.runs[email]
  if (!run) return {}
  const change = (part: Partial<Run>) => ({ runs: { ...s.runs, [email]: { ...run, elapsed, ...part } } })
  switch (e.kind) {
    case 'checkpoint':
      return change({ token: e.token, tokenKind: 'checkpoint' })
    case 'waiting':
      return change({ token: e.token, tokenKind: 'approval', status: 'waiting' })
    case 'error':
      return change(afterFailure(run, { code: e.code, message: e.message, retryable: e.retryable }, e.token))
    case 'action_result': {
      const { token, ...event } = e
      const effect = e.effect
        ? applyEffect(s, e.effect)
        : { audit: [...s.audit, log(email, `Denied: ${e.name.replaceAll('_', ' ')}. Nothing was changed.`)] }
      return {
        ...effect,
        ...change({
          events: addEvent(run.events, { ...event, t: elapsed }),
          ...(token ? { token, tokenKind: 'checkpoint' as const } : {}),
        }),
      }
    }
    case 'finished': {
      const d = e.decision
      const text = d?.verdict
        ? `Investigation finished. Verdict ${d.verdict}, confidence ${Math.round(d.confidence * 100)}%.`
        : 'Investigation finished without a verdict. A person needs to look at it.'
      return {
        audit: [...s.audit, log(email, text)],
        ...change({ events: addEvent(run.events, { ...e, t: elapsed }), status: 'finished', token: null, tokenKind: null }),
      }
    }
    default:
      return change({ events: addEvent(run.events, { ...e, t: elapsed }) })
  }
}

/** Only one tab may work on an email. The browser frees the lock by itself if that tab closes. */
async function lock(email: string): Promise<(() => void) | null> {
  if (!navigator.locks) return () => {}
  const once = () =>
    new Promise<(() => void) | null>((resolve) => {
      navigator.locks
        .request(RUN_LOCK + email, { ifAvailable: true }, (held) =>
          held ? new Promise<void>((free) => resolve(free)) : resolve(null),
        )
        .catch(() => resolve(() => {}))
    })
  // A lock let go a moment ago, by Pause for example, takes a moment to be free.
  return (await once()) ?? (await new Promise((r) => setTimeout(r, 200)).then(once))
}

function release(email: string, job: Job): void {
  if (active.get(email) !== job) return
  active.delete(email)
  ownRuns.delete(email)
  job.unlock()
  // The lock takes a moment to be free. Until then it looks like another tab's.
  setTimeout(() => void settleRuns(), 300)
}

type Endpoint = 'start' | 'continue' | 'approve'

/**
 * Works on one email until it waits, finishes, fails or is paused. `extra` gives the first request's body once the
 * email is ours, or null if there is nothing left to do, because another tab may have changed it in the meantime.
 */
async function work(email: string, endpoint: Endpoint, extra: () => object | null): Promise<void> {
  if (active.has(email) || !(await hasPasscode()) || active.has(email)) return
  const job: Job = { controller: new AbortController(), elapsed: () => getState().runs[email]?.elapsed ?? 0, unlock: () => {} }
  active.set(email, job)
  const mine = () => active.get(email) === job
  const unlock = await lock(email)
  if (!unlock || !mine()) {
    unlock?.()
    if (mine()) active.delete(email)
    void settleRuns()
    return
  }
  job.unlock = unlock
  ownRuns.add(email)
  setState((s) => ({ elsewhere: s.elsewhere.filter((name) => name !== email) }))
  try {
    await drive(email, endpoint, extra(), job, mine)
  } finally {
    release(email, job)
  }
}

async function drive(email: string, endpoint: Endpoint, body: object | null, job: Job, mine: () => boolean): Promise<void> {
  while (body && mine()) {
    const run = getState().runs[email]
    if (!run) return
    const before = run.elapsed
    let sentAt = 0
    job.elapsed = () => before + (sentAt ? Date.now() - sentAt : 0)
    patchRun(email, () => ({ status: 'running', error: null }))

    let again = false
    try {
      await postStream(
        endpoint,
        { ...run.inputs, ...body },
        job.controller.signal,
        (e) => {
          if (!mine()) return
          const now = ['checkpoint', 'waiting', 'error', 'action_result', 'finished'].includes(e.kind)
          setState((s) => applyEvent(s, email, e, job.elapsed()), now)
          if (e.kind === 'checkpoint') again = e.resume
          if (e.kind === 'action_result' && e.effect) void refreshPlan()
          if (e.kind === 'waiting' || e.kind === 'error' || e.kind === 'finished') release(email, job)
        },
        // Time spent typing the passcode is not time the agent worked.
        () => (sentAt = Date.now()),
      )
      if (mine() && !again) throw new ApiError(LOST.code, LOST.message, 0)
    } catch (e) {
      if (!mine()) return
      const error = e instanceof ApiError ? { code: e.code, message: e.message, retryable: true } : LOST
      patchRun(email, (r) => ({ ...afterFailure(r, error), elapsed: job.elapsed() }), true)
      return
    }
    endpoint = 'continue'
    body = { token: getState().runs[email]?.token }
  }
}

export async function startRun(email: string, blockRequested: boolean): Promise<void> {
  await work(email, 'start', () => {
    if (!getState().emails[email]) return null // a reset in another tab took it away
    setState((s) => {
      const row = s.plan.rows.find((r) => r.name === email)
      const run: Run = {
        email,
        status: 'running',
        events: [],
        token: null,
        tokenKind: null,
        error: null,
        startedAt: new Date().toISOString(),
        elapsed: 0,
        blockRequested,
        evidence: s.plan.findings[email],
        estimate: row && { score: row.score, band: row.band, reasons: row.reasons },
        inputs: {
          name: email,
          raw: s.emails[email].raw,
          tickets: s.tickets.slice(-200),
          cases: s.cases.slice(-100),
          blocklist: s.blocklist.slice(-200),
        },
      }
      return { runs: { ...s.runs, [email]: run }, audit: [...s.audit, log(email, 'Investigation started.')] }
    }, true)
    return { block_requested: blockRequested }
  })
}

/** Starts over with the same choice about blocking the sender. */
export function restartRun(email: string): Promise<void> {
  return startRun(email, getState().runs[email]?.blockRequested ?? false)
}

export async function continueRun(email: string): Promise<void> {
  const run = getState().runs[email]
  if (!run) return
  if (!run.token) return restartRun(email)
  await work(email, 'continue', () => {
    const now = getState().runs[email]
    return now?.token && now.tokenKind === 'checkpoint' ? { token: now.token } : null
  })
}

/** `asked` is the token of the card that was answered, so an answer can never land on a different action. */
export async function answer(email: string, asked: string | null, decision: 'approve' | 'deny'): Promise<void> {
  await work(email, 'approve', () => {
    const now = getState().runs[email]
    return asked && now?.token === asked && now.tokenKind === 'approval' && now.status === 'waiting'
      ? { token: asked, decision }
      : null
  })
}

export function stopRun(email: string): void {
  const job = active.get(email)
  if (!job) return
  const elapsed = job.elapsed()
  patchRun(
    email,
    (r) => (r.status === 'running' ? { status: r.tokenKind === 'approval' ? 'waiting' : 'paused', elapsed } : {}),
    true,
  )
  release(email, job)
  job.controller.abort()
}

export function stopAll(): void {
  for (const email of [...active.keys()]) stopRun(email)
}

onOtherTab({ reset: stopAll, sorted: () => void refreshPlan() })
