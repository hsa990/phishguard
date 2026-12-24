import { afterEach, describe, expect, it, vi } from 'vitest'
import { onPasscodeNeeded, postStream, tryPasscode } from './api'
import { afterFailure, answer, applyEvent, continueRun, startRun } from './run'
import { getState, mergeSaved, resetDemo, type Saved } from './store'
import type { Effect, Run, StreamEvent } from './types'

const run = (part: Partial<Run> = {}): Run => ({
  email: '009.eml',
  status: 'running',
  events: [],
  token: 'old',
  tokenKind: 'approval',
  error: null,
  startedAt: '',
  elapsed: 0,
  inputs: { name: '009.eml', raw: 'x', tickets: [], cases: [], blocklist: [] },
  ...part,
})
const saved = (part: Partial<Saved> = {}): Saved => ({
  emails: { '009.eml': { raw: 'x', folder: 'inbox', added: false } },
  tickets: [],
  drafts: [],
  blocklist: [],
  cases: [],
  audit: [],
  applied: [],
  runs: { '009.eml': run() },
  ...part,
})
const effect: Effect = { kind: 'quarantine', id: 'r:q', email: '009.eml', at: '', reason: 'why' }
const result = { kind: 'action_result', n: 4, id: 'a', name: 'quarantine_email', approved: true, text: '' } as const

/** Answers each request in turn with these events, and remembers what was asked. */
function server(...replies: (StreamEvent[] | Response)[]) {
  const asked: { url: string; body: Record<string, unknown>; passcode: string }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    asked.push({ url, body: JSON.parse(init.body as string), passcode: headers['X-Demo-Passcode'] })
    if (url.endsWith('plan')) return Response.json({ plan: [], emails: {} })
    const next = replies.shift() ?? []
    return next instanceof Response ? next : new Response(next.map((e) => JSON.stringify(e) + '\n').join(''))
  })
  return asked
}
const refuse = (code: string, status: number) => Response.json({ code, message: 'No.' }, { status })
const now = () => getState().runs['009.eml']

afterEach(() => {
  vi.unstubAllGlobals()
  resetDemo()
})

describe('one event', () => {
  it('saves an action, its effect and the next token together', () => {
    const s = applyEvent(saved(), '009.eml', { ...result, effect, token: 'next' }, 5)
    expect(s.emails!['009.eml'].folder).toBe('quarantine')
    expect(s.runs!['009.eml']).toMatchObject({ token: 'next', tokenKind: 'checkpoint', elapsed: 5 })
    expect(JSON.stringify(s.runs!['009.eml'].events)).not.toContain('next')
  })
  it('changes nothing but the log when the answer was no', () => {
    const s = applyEvent(saved(), '009.eml', { ...result, approved: false, effect: null, token: 'next' }, 5)
    expect([s.emails, s.audit!.length]).toEqual([undefined, 1])
  })
})

describe('after a failure', () => {
  const error = (code: string) => ({ code, message: '', retryable: true })
  it('an answer that did not arrive can be given again', () => {
    for (const code of ['offline', 'connection', 'slow_down', 'server', 'rate_limited'])
      expect(afterFailure(run(), error(code))).toMatchObject({ status: 'waiting' })
  })
  it('a run the server no longer accepts must start again', () => {
    for (const code of ['expired', 'bad_state', 'changed', 'too_long', 'nothing_pending'])
      expect(afterFailure(run(), error(code))).toMatchObject({ status: 'paused', token: null, error: { retryable: false } })
  })
  it('a checkpoint is kept, even when the daily quota is gone', () => {
    expect(afterFailure(run(), { ...error('daily_quota'), retryable: false }, 'cp')).toMatchObject({
      status: 'paused',
      token: 'cp',
      tokenKind: 'checkpoint',
    })
  })
})

describe('a run', () => {
  const vote = { kind: 'nudge', n: 0, agent: 'tier1', text: '' } as const
  it('continues by itself, asks, and keeps the wish to block when started again', async () => {
    const asked = server(
      [],
      [vote, { kind: 'checkpoint', n: 1, token: 'a', resume: true }],
      [{ kind: 'waiting', n: 2, token: 'b' }],
      refuse('expired', 410),
      [{ kind: 'waiting', n: 2, token: 'c' }],
    )
    await tryPasscode('x')
    await startRun('009.eml', true)
    expect(now()).toMatchObject({ status: 'waiting', token: 'b' })
    await answer('009.eml', 'b', 'approve')
    expect(now()).toMatchObject({ status: 'paused', token: null })
    await continueRun('009.eml')
    expect(asked.map((a) => [a.url, a.body.token, a.body.decision, a.body.block_requested]).slice(1)).toEqual([
      ['/api/start', undefined, undefined, true],
      ['/api/continue', 'a', undefined, undefined],
      ['/api/approve', 'b', 'approve', undefined],
      ['/api/start', undefined, undefined, true],
    ])
  })
  it('can be answered while the last request is still closing', async () => {
    server([], [{ kind: 'waiting', n: 2, token: 'b' }], [{ kind: 'waiting', n: 3, token: 'c' }])
    await tryPasscode('x')
    const first = startRun('009.eml', false)
    await vi.waitFor(() => expect(now()?.status).toBe('waiting'))
    await answer('009.eml', 'b', 'deny')
    await first
    expect(now()).toMatchObject({ status: 'waiting', token: 'c' })
  })
  it('never takes an answer meant for an earlier card', async () => {
    const asked = server([], [{ kind: 'waiting', n: 2, token: 'quarantine' }], [{ kind: 'waiting', n: 3, token: 'ticket' }])
    await tryPasscode('x')
    await startRun('009.eml', false)
    await answer('009.eml', 'quarantine', 'approve')
    await answer('009.eml', 'quarantine', 'approve')
    expect(asked.filter((a) => a.url.endsWith('approve')).map((a) => a.body.token)).toEqual(['quarantine'])
    expect(now()).toMatchObject({ status: 'waiting', token: 'ticket' })
  })
  it('that loses its connection keeps its last step', async () => {
    server([], [{ kind: 'checkpoint', n: 1, token: 'a', resume: false }, vote])
    await tryPasscode('x')
    await startRun('009.eml', false)
    expect(now()).toMatchObject({ status: 'paused', token: 'a', error: { code: 'connection' } })
  })
})

describe('the passcode', () => {
  it('may hold any characters', async () => {
    const asked = server()
    for (const code of ['blue horse 42', '50%-off^ "x"', 'كلمة']) {
      await tryPasscode(code)
      expect(decodeURIComponent(asked.at(-1)!.passcode)).toBe(code)
      expect(asked.at(-1)!.passcode).toMatch(/^[\x21-\x7e]+$/)
    }
  })
  it('is asked for again when it changed, and the clock starts after that', async () => {
    server([], refuse('passcode', 401), [], [{ kind: 'waiting', n: 0, token: 't' }])
    await tryPasscode('old')
    const seen: string[] = []
    onPasscodeNeeded(async () => {
      seen.push('asked')
      await tryPasscode('new').catch(() => {})
      return true
    })
    await postStream('start', {}, new AbortController().signal, () => seen.push('event'), () => seen.push('sent'))
    onPasscodeNeeded(null)
    expect(seen.slice(0, 3)).toEqual(['sent', 'asked', 'sent'])
  })
})

describe('two tabs', () => {
  const entry = (text: string) => ({ at: '', email: '', text })
  it('keep what each of them added', () => {
    const base = saved({ audit: [entry('old')] })
    const mine = { ...base, audit: [...base.audit, entry('mine')], blocklist: ['a.com'] }
    const theirs = JSON.parse(JSON.stringify({ ...base, audit: [...base.audit, entry('theirs')], blocklist: ['b.com'] }))
    theirs.emails['009.eml'].folder = 'quarantine'
    const s = mergeSaved(base, mine, theirs)
    expect(s.audit.map((a) => a.text)).toEqual(['old', 'theirs', 'mine'])
    expect(s.blocklist).toEqual(['b.com', 'a.com'])
    expect(s.emails['009.eml'].folder).toBe('quarantine')
  })
  it('leave a run to the tab that is working on it', () => {
    const base = saved()
    const theirs = { ...base, runs: { '009.eml': run({ status: 'paused' }) } }
    expect(mergeSaved(base, base, theirs, new Set(['009.eml'])).runs['009.eml'].status).toBe('running')
    expect(mergeSaved(base, base, theirs).runs['009.eml'].status).toBe('paused')
  })
  it('are both emptied by a reset in either', () => {
    const base = saved({ blocklist: ['a.com'] })
    const reset = saved({ epoch: '2', runs: {} })
    const busy = { ...base, blocklist: ['a.com', 'b.com'] }
    expect(mergeSaved(base, busy, reset)).toBe(reset)
    expect(mergeSaved(base, reset, busy)).toBe(reset)
  })
})
