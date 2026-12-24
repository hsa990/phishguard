import { describe, expect, it } from 'vitest'
import { defang, ticketsToCsv, timeLeft } from './format'
import { applyEffect, readSaved, type Saved } from './store'
import { addEvent, buildView, markText } from './timeline'
import type { Effect, RunEvent, Ticket } from './types'

const ticket: Ticket = {
  ticket_id: 'TKT-A',
  email_file: '009.eml',
  sender: 'a@b.com',
  subject: '=HYPERLINK("http://evil","x")',
  verdict: 'Phishing',
  severity: 'High',
  indicators: 'one, "two"',
  opened_at: '2026-12-24T10:00:00+00:00',
  sla_due: '2026-12-24T14:00:00+00:00',
  status: 'Open',
}

const saved = (): Saved => ({
  emails: { '009.eml': { raw: 'x', folder: 'inbox', added: false } },
  tickets: [],
  drafts: [],
  blocklist: [],
  cases: [],
  audit: [],
  applied: [],
  runs: {},
})

describe('CSV export', () => {
  it('never lets a cell run as a formula, and quotes the rest', () => {
    const csv = ticketsToCsv([ticket, { ...ticket, subject: ' +1', sender: '@x', indicators: '-2\n3' }])
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`)
    expect(csv).toContain(`"' +1"`)
    expect(csv).toContain(`"'@x"`)
    expect(csv).toContain(`"'-2\n3"`)
    expect(csv).toContain('"one, ""two"""')
  })
})

describe('effects', () => {
  it('apply once, however often they arrive', () => {
    const effect: Effect = { kind: 'ticket', id: 'r:ticket', email: '009.eml', at: '', ticket, case: {} as never }
    let s = saved()
    s = { ...s, ...applyEffect(s, effect) }
    s = { ...s, ...applyEffect(s, effect) }
    expect(s.tickets).toHaveLength(1)
    expect(s.audit).toHaveLength(1)
  })
  it('move the email', () => {
    const s = applyEffect(saved(), { kind: 'quarantine', id: 'r:q', email: '009.eml', at: '', reason: 'why' })
    expect(s.emails!['009.eml'].folder).toBe('quarantine')
  })
})

describe('saved data', () => {
  it('is refused when its shape is wrong', () => {
    for (const bad of [null, '', '{', '[]', '{}', JSON.stringify({ ...saved(), tickets: {} })])
      expect(readSaved(bad)).toBeNull()
    expect(readSaved(JSON.stringify(saved()))).toEqual(saved())
  })
  it('turns a run that was cut off into one that can continue', () => {
    const run = { status: 'running', tokenKind: 'checkpoint', events: [], inputs: {} }
    const s = readSaved(JSON.stringify({ ...saved(), runs: { a: run, b: { ...run, tokenKind: 'approval' } } }))!
    expect([s.runs.a.status, s.runs.b.status]).toEqual(['paused', 'waiting'])
  })
})

describe('timeline', () => {
  const ev = (n: number, rest: object) => ({ n, t: 0, ...rest }) as RunEvent
  it('replaces steps that are redone after a failure', () => {
    let events: RunEvent[] = []
    for (const n of [0, 1, 2, 3, 2, 3]) events = addEvent(events, ev(n, { kind: 'nudge', text: String(n) }))
    expect(events.map((e) => e.n)).toEqual([0, 1, 2, 3])
  })
  it('puts the senior analyst inside the escalation and the answer on the action', () => {
    const view = buildView([
      ev(0, { kind: 'reasoning_started', agent: 'tier1', samples: 3 }),
      ev(1, { kind: 'sample', agent: 'tier1', index: 1, total: 3, verdict: 'Phishing', trace: '' }),
      ev(2, { kind: 'escalation_started', reason: 'split', tier1: 'Phishing' }),
      ev(3, { kind: 'tool_call', agent: 'senior', id: 'a', name: 'read_email', args: {} }),
      ev(4, { kind: 'tool_result', agent: 'senior', id: 'a', name: 'read_email', text: 'ok' }),
      ev(5, { kind: 'escalation_finished', verdict: 'Phishing', text: 'yes', limit: false }),
      ev(6, { kind: 'tool_call', agent: 'tier1', id: 'b', name: 'quarantine_email', args: {} }),
      ev(7, { kind: 'approval', id: 'b', name: 'quarantine_email', args: {}, warnings: [], decision: null }),
      ev(8, { kind: 'action_result', id: 'b', name: 'quarantine_email', approved: false, text: '', effect: null }),
    ])
    expect(view.items.map((i) => i.type)).toEqual(['vote', 'escalation', 'action'])
    expect(view.items[1]).toMatchObject({ items: [{ type: 'tool', result: 'ok' }], done: { verdict: 'Phishing' } })
    expect(view.items[2]).toMatchObject({ approved: false })
  })
})

describe('text helpers', () => {
  it('marks words without losing or changing any text', () => {
    const text = 'Pay TODAY, today. <b>x</b>'
    const pieces = markText(text, [
      { find: 'today', level: 'strong', why: 'w' },
      { find: 'day', level: 'weak', why: 'w' },
      { find: '', level: 'weak', why: 'w' },
    ])
    expect(pieces.map((p) => p.text).join('')).toBe(text)
    expect(pieces.filter((p) => p.level).map((p) => p.text)).toEqual(['TODAY', 'today'])
  })
  it('marks a phrase that was wrapped onto two lines', () => {
    const pieces = markText('complete the wire\n  transfer now, don\u2019t tell (x)', [
      { find: 'wire transfer', level: 'strong', why: 'w' },
      { find: "don't tell", level: 'strong', why: 'w' },
      { find: '(x)', level: 'weak', why: 'w' },
    ])
    expect(pieces.filter((p) => p.level).map((p) => p.text)).toEqual(['wire\n  transfer', 'don\u2019t tell', '(x)'])
  })
  it('marks only what the checks matched', () => {
    const words = (find: string) => ({ find, level: 'weak' as const, why: 'w', words: true })
    const text = 'Your OTP, footprint, hotpots, embankment, bank, insurgent, Urgent, mypassword. \u0130stanbul bank [a-b/c]'
    const marked = markText(text, [words('otp'), words('bank'), words('urgent'), words('password'), { find: '[a-b/c]', level: 'info', why: 'w' }])
    expect(marked.filter((p) => p.level).map((p) => p.text)).toEqual(['OTP', 'bank', 'Urgent', 'password', 'bank', '[a-b/c]'])
    expect(marked.map((p) => p.text).join('')).toBe(text)
  })
  it('makes links safe to read', () => {
    expect(defang('https://evil.com/a')).toBe('hxxps://evil[.]com/a')
  })
  it('says when a ticket is late', () => {
    expect(timeLeft('2026-12-24T14:00:00Z', Date.parse('2026-12-24T10:00:00Z'))).toEqual({ text: '4 h left', late: false })
    expect(timeLeft('2026-12-24T14:00:00Z', Date.parse('2026-12-24T15:00:00Z')).late).toBe(true)
  })
})
