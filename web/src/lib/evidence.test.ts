import { describe, expect, it } from 'vitest'
import recording from '../../recorded/009.json'
import { EXCERPT_FINDINGS } from '../screens/Home'
import sample from '../../samples/004.eml?raw'
import { bodyCut, buildEvidence, plain, safeText, segments, wordsIn } from './evidence'
import { queueHash, readQueue, readRoute } from './route'
import { collectFindings } from './timeline'
import type { Finding, ParsedEmail, RunEvent } from './types'

const LINK = 'http://192.168.44.9/m365/login'
const email = (more: Partial<ParsedEmail> = {}): ParsedEmail => ({
  sender: 'Microsoft 365 <security@micros0ft.com>',
  display_name: 'Microsoft 365',
  address: 'security@micros0ft.com',
  domain: 'micros0ft.com',
  reply_to: '',
  to: 'hisham@company.com',
  subject: 'Your password expires today, act now',
  date: '',
  body: `Act now to keep access.\n\nReset your password: ${LINK}\n\nMicrosoft Account Team`,
  body_from_html: false,
  body_length: 10,
  html_body: '',
  html_differs: false,
  links: [LINK],
  link_count: 1,
  attachments: [],
  attachment_count: 0,
  unreadable: [],
  ...more,
})
const finding = (code: string, spots: Finding['spots'], level: Finding['level'] = 'strong'): Finding => ({
  code,
  text: `about ${code}`,
  level,
  spots,
})
/** The marked words of one number, part by part. */
const marked = (e: ReturnType<typeof buildEvidence>, n: number) =>
  Object.entries(e.parts).flatMap(([part, p]) =>
    p!.spans.filter((s) => s.n === n).map((s) => [part, p!.text.slice(s.from, s.to)]),
  )
const domain: Finding['spots'] = [['from', 'micros0ft.com']]
const link: Finding['spots'] = [['link', LINK]]

describe('numbering', () => {
  it('gives checks that point at the same words one number, in the order they were reported', () => {
    const e = buildEvidence(email(), [
      finding('digits_in_domain', domain),
      finding('lookalike', domain),
      finding('http_link', link, 'weak'),
      finding('raw_ip', link),
      finding('links_clean', [], 'safe'),
    ])
    expect(e.exhibits.map((x) => [x.n, x.level, x.findings.map((f) => f.code)])).toEqual([
      [1, 'strong', ['digits_in_domain', 'lookalike']],
      [2, 'strong', ['http_link', 'raw_ip']],
    ])
    expect(e.exhibits[1].title).toBe('Link to an IP address')
    expect(e.clear.map((f) => f.code)).toEqual(['links_clean'])
  })
  it('counts a finding once when a run reports it again, and keeps earlier numbers when more arrive', () => {
    const first = [finding('lookalike', domain), finding('raw_ip', link)]
    const later = buildEvidence(email(), [...first, ...first, finding('asks', [['text', 'your password']])])
    expect(later.exhibits.map((x) => x.findings.length)).toEqual([1, 1, 1])
    expect(later.exhibits.slice(0, 2).map((x) => x.key)).toEqual(buildEvidence(email(), first).exhibits.map((x) => x.key))
  })
  it('never renumbers while the real recorded run plays', () => {
    const events = recording.events as unknown as RunEvent[]
    let before: string[] = []
    for (let i = 0; i <= events.length; i++) {
      const now = buildEvidence(recording.email as ParsedEmail, collectFindings(events.slice(0, i))).exhibits.map((x) => x.key)
      expect(now.slice(0, before.length)).toEqual(before)
      before = now
    }
    expect(before.length).toBeGreaterThan(3)
  })
})

describe('marking', () => {
  it('marks the domain that sent the message, not the same words in the sender name', () => {
    const e = buildEvidence(email({ sender: 'micros0ft.com help <security@micros0ft.com>' }), [finding('lookalike', domain)])
    expect(e.parts.from!.spans).toEqual([{ from: 29, to: 42, n: 1 }])
    const twice = buildEvidence(email({ sender: '"security@micros0ft.com" <security@micros0ft.com>' }), [finding('lookalike', domain)])
    expect(twice.parts.from!.spans).toEqual([{ from: 35, to: 48, n: 1 }])
  })
  it('marks nothing and says why when the place is not certain', () => {
    const unclear = buildEvidence(email({ sender: 'security@micros0ft.com, security@micros0ft.com' }), [finding('lookalike', domain)])
    expect(unclear.exhibits[0]).toMatchObject({ anchored: false, why: expect.stringContaining('cannot be placed') })
    expect(unclear.pins).toEqual({})
    const none = buildEvidence(email(), [finding('auth_failed', [])])
    expect(none.exhibits[0]).toMatchObject({ anchored: false, why: expect.stringContaining('mail server') })
    const name = buildEvidence(email({ sender: 'Ann Ann <a@b.com>', address: 'a@b.com', domain: 'b.com' }), [
      finding('borrowed_name', [['from', 'Ann']]),
    ])
    expect(name.exhibits[0].anchored).toBe(false)
  })
  it('does not choose between two uses of a word that the checks skip in a legal footer', () => {
    const urgency = [finding('urgency', [['text', 'immediately']], 'weak')]
    const footer = 'Pay immediately.\n\nIf you received this in error, tell us immediately.'
    expect(buildEvidence(email({ subject: '', body: footer }), urgency).exhibits[0].anchored).toBe(false)
    expect(buildEvidence(email({ subject: '', body: 'Pay immediately.' }), urgency).exhibits[0].anchored).toBe(true)
    // The rest of the message is not shown, so it could hold the one that counted.
    expect(buildEvidence(email({ subject: '', body: 'Pay immediately.', body_length: 90 }), urgency).exhibits[0].anchored).toBe(false)
  })
  it('anchors the domain at its @, also when the address ends in a dot', () => {
    const e = buildEvidence(email({ sender: 'Pay <x@evil5.ru.>', address: 'x@evil5.ru.', domain: 'evil5.ru' }), [
      finding('digits_in_domain', [['from', 'evil5.ru']]),
    ])
    expect(marked(e, 1)).toEqual([['from', 'evil5.ru']])
  })
  it('marks no footer word when a part of the HTML version is not shown', () => {
    const e = buildEvidence(email({ subject: '', body: 'Notify us immediately.', html_body: 'x'.repeat(20_000) }), [
      finding('urgency', [['text', 'immediately']], 'weak'),
    ])
    expect(e.exhibits[0].anchored).toBe(false)
  })
  it('marks a phrase and its plural as one place, with the pin after the word', () => {
    const e = buildEvidence(email({ subject: '', body: 'Please buy gift cards today.' }), [
      finding('asks', [['text', 'gift card'], ['text', 'gift cards']]),
    ])
    const { text, spans } = e.parts.body!
    expect(segments(text, spans, [1]).filter((s) => s.ns.length)).toEqual([{ text: 'gift cards', ns: [1], pins: [1] }])
  })
  it('makes a listed link safe from end to end, even with spaces in it', () => {
    const links = ['https:// @evil.com/login', 'http://paypal.com @evil.com/login.php']
    const e = buildEvidence(email({ body: '', links }), [])
    expect(e.parts['link-0']!.text).toBe('hxxps:// @evil[.]com/login')
    expect(e.parts['link-1']!.text).toBe('hxxp://paypal[.]com @evil[.]com/login[.]php')
    expect(plain('see https:// now')).toBe('see hxxps:// now')
  })
  it('stays fast on a link made of dots', () => {
    const links = Array.from({ length: 19 }, (_, i) => `http://e${i}.example/`)
    const body = `${links.join(' ')} http://a${'.'.repeat(19_000)}x`
    const began = performance.now()
    buildEvidence(email({ body, links }), links.map((l) => finding('http_link', [['link', l]])))
    expect(performance.now() - began).toBeLessThan(500)
  })
  it('marks whole links only, shown in their safe form', () => {
    const body = `${LINK}/more then (${LINK}).`
    const e = buildEvidence(email({ body, links: [`${LINK}/more`, LINK] }), [finding('raw_ip', link)])
    expect(marked(e, 1)).toEqual([
      ['body', 'hxxp://192[.]168[.]44[.]9/m365/login'],
      ['link-1', 'hxxp://192[.]168[.]44[.]9/m365/login'],
    ])
    expect(e.parts.body!.text).not.toMatch(/https?:/)
    expect(e.pins).toEqual({ 1: 'body' })
  })
  it('marks every use of a word the check counted, with one pin', () => {
    const e = buildEvidence(email(), [finding('credential_words', [['text', 'password']])])
    expect(marked(e, 1)).toEqual([
      ['body', 'password'],
      ['subject', 'password'],
    ])
    expect(e.pins).toEqual({ 1: 'body' })
  })
  it('finds words the way the checks do', () => {
    const at = (text: string, find: string) => wordsIn(text, find).map(([a, b]) => text.slice(a, b))
    expect(at('complete the wire\n  transfer now', 'wire transfer')).toEqual(['wire\n  transfer'])
    expect(at('don\u2019t tell', "don't tell")).toEqual(['don\u2019t tell'])
    expect(at('Your OTP, footprint, hotpots', 'otp')).toEqual(['OTP'])
    expect(at('embankment, bank, \u0130stanbul bank', 'bank')).toEqual(['bank', 'bank'])
    expect(at('insurgent, Urgent', 'urgent')).toEqual(['Urgent'])
    expect(at('mypassword', 'password')).toEqual(['password'])
    expect(at('[a-b/c] x', '[a-b/c]')).toEqual(['[a-b/c]'])
    expect(at('anything', ' ')).toEqual([])
  })
})

describe('drawing', () => {
  it('cuts overlapping marks without losing or changing any text', () => {
    const e = buildEvidence(email({ body: 'It expires today. <b>your password</b>', subject: '' }), [
      finding('urgency', [['text', 'expires today']], 'weak'),
      finding('time_pressure', [['text', 'today']], 'weak'),
      finding('asks', [['text', 'your password']]),
      finding('credential_words', [['text', 'password']]),
    ])
    const { text, spans } = e.parts.body!
    const cut = segments(text, spans, [1, 2, 3, 4])
    expect(cut.map((s) => s.text).join('')).toBe('It expires today. <b>your password</b>')
    expect(cut.filter((s) => s.ns.length).map((s) => [s.text, s.ns, s.pins])).toEqual([
      ['expires ', [1], []],
      ['today', [1, 2], [1, 2]],
      ['your ', [3], []],
      ['password', [3, 4], [3, 4]],
    ])
  })
  it('counts characters the way the server does', () => {
    expect(bodyCut(email({ body: '\u{1F600}'.repeat(30), body_length: 40 }))).toBe(true)
    expect(bodyCut(email({ body: '\u{1F600}'.repeat(30), body_length: 30 }))).toBe(false)
  })
  it('keeps positions right after a link was made longer', () => {
    const safe = safeText('see http://a.b.c/x now')
    expect(safe.text).toBe('see hxxp://a[.]b[.]c/x now')
    expect(safe.text.slice(safe.at(4), safe.at(18))).toBe('hxxp://a[.]b[.]c/x')
    expect(safe.text.slice(safe.at(19))).toBe('now')
  })
})

describe('the home page excerpt', () => {
  it('is really in the sample email', () => {
    expect(sample).toContain('Subject: Your password expires today, act now')
    for (const f of EXCERPT_FINDINGS) for (const [, text] of f.spots) expect(sample).toContain(text)
  })
})

describe('addresses', () => {
  it('open the same screens as before, with the home page in front', () => {
    const screens = ['', '#/', '#/inbox', '#/results', '#/recorded', '#/how', '#/email/004.eml'].map((h) => readRoute(h))
    expect(screens.map((r) => [r.screen, r.name])).toEqual([
      ['', ''],
      ['', ''],
      ['inbox', ''],
      ['results', ''],
      ['recorded', ''],
      ['how', ''],
      ['email', '004.eml'],
    ])
    expect(readRoute('#/constructor').screen).toBe('inbox')
    expect(readRoute('#/email/%E0%A4%A')).toMatchObject({ screen: 'email', name: '' })
  })
  it('remember the queue, and ignore a filter nobody knows', () => {
    const back = readQueue(readRoute(queueHash('soon', '006.eml')).query)
    expect(back).toEqual({ show: 'soon', at: '006.eml' })
    expect(readQueue(readRoute('#/inbox?show=constructor').query)).toEqual({ show: 'all', at: '' })
    expect(queueHash('all', '')).toBe('#/inbox')
  })
})
