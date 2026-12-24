import type { Finding, Level, ParsedEmail } from './types'

/** A part of the message, as it is drawn. */
export type Part = 'from' | 'reply_to' | 'subject' | 'body' | 'html' | `link-${number}` | `attachment-${number}`

export interface Span {
  from: number
  to: number
  n: number
}

/** One numbered piece of evidence. Checks that point at exactly the same words share a number. */
export interface Exhibit {
  n: number
  key: string
  level: Exclude<Level, 'safe'>
  title: string
  findings: Finding[]
  /** Whether anything in the shown message could be marked for certain. */
  anchored: boolean
  /** Why nothing is marked. Empty when `anchored`. */
  why: string
}

export interface Evidence {
  exhibits: Exhibit[]
  /** Checks that found nothing. They are never numbered, because they are not signs. */
  clear: Finding[]
  /** What to draw for each part: links are already made safe, and spans count in this text. */
  parts: Partial<Record<Part, { text: string; spans: Span[] }>>
  /** The part that carries each number's pin: the first place it is marked. */
  pins: Record<number, Part>
}

const TITLE: Record<string, string> = {
  blocklisted: 'Sender on your blocklist',
  several_senders: 'More than one sender address',
  auth_failed: 'Failed a sender check',
  no_sender: 'No readable sender',
  allowlisted: 'Known sender domain',
  lookalike: 'Lookalike sender domain',
  digits_in_domain: 'Digits inside the sender domain',
  odd_domain: 'Unusual sender domain',
  unknown_sender: 'Unknown sender',
  shortened_link: 'Shortened link',
  raw_ip: 'Link to an IP address',
  http_link: 'Unencrypted link',
  embedded_user: 'Disguised link',
  odd_link: 'Oddly written link',
  risky_attachment: 'Risky attachment type',
  urgency: 'Urgent wording',
  credential_words: 'Mentions credentials or payment details',
  html_differs: 'Two versions that disagree',
  unreadable: 'Parts that could not be read',
  address_in_name: 'Sender name shows another address',
  freemail_identity: 'Role claimed from a free account',
  borrowed_name: 'Name of a company it was not sent from',
  reply_to: 'Replies go somewhere else',
  asks: 'Asks for something sensitive',
  pressure_secrecy: 'Pressure and secrecy together',
  time_pressure: 'Time pressure on a sensitive request',
}

/** Why some checks have no words to point at. */
const WHOLE: Record<string, string> = {
  several_senders: 'This check counts the addresses in the header, so there is no single place to mark.',
  auth_failed: 'This comes from the mail server’s own record, which is not part of the message shown.',
  no_sender: 'There is no address to mark.',
  html_differs: 'This check compares the two versions as a whole, so there is no single place to mark.',
  unreadable: 'The parts it is about could not be read, so they cannot be marked.',
}
const UNPLACED =
  'What this check matched cannot be placed for certain in the message shown here, so nothing is marked.'

export const titleOf = (f: Finding): string => TITLE[f.code] ?? 'Finding'

/**
 * Links as they may be shown: nothing in them can be clicked or opened. `at` maps old positions to new ones.
 * With `whole` the text is one link from end to end, which may hold spaces.
 */
export function safeText(text: string, whole = false): { text: string; at: (i: number) => number } {
  const dots: number[] = []
  const out = text.replace(whole ? /[^]+/ : /https?:\/\/\S*/gi, (url, start: number) => {
    for (let i = 0; i < url.length; i++) if (url[i] === '.') dots.push(start + i)
    return url.replace(/http(?=s?:)/gi, 'hxxp').replaceAll('.', '[.]')
  })
  // Each dot became three characters.
  return { text: out, at: (i) => i + 2 * dots.filter((d) => d < i).length }
}

/** For values that are only shown and never marked. */
export const plain = (text: string): string => safeText(text).text

/** Characters as the server counts them. An emoji is one, not two. */
export const size = (text: string): number => {
  let n = 0
  for (const _ of text) n++
  return n
}

/** The server sends at most this much of each version of the text. */
const SENT = 20_000
export const htmlCut = (email: ParsedEmail): boolean => size(email.html_body) >= SENT
export const bodyCut = (email: ParsedEmail): boolean => email.body_length > size(email.body)

/** The checks find these inside longer words too, such as "mypassword". */
const ANYWHERE = new Set(['password', 'credential', 'card number'])

/** Every place where a word or phrase from the checks stands, matched the way the checks match it. */
export function wordsIn(text: string, find: string): [number, number][] {
  // The checks read wrapped lines as one, and curly apostrophes as straight ones.
  const parts = find.trim().split(/\s+/)
  if (!parts[0]) return []
  const phrase = parts.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll("'", "['\u2019]")).join('\\s+')
  const word = find.toLowerCase()
  const start = ANYWHERE.has(word) ? '' : '(?<![\\p{L}\\p{N}_])'
  const end = word === 'otp' ? '(?![\\p{L}\\p{N}_])' : ''
  return [...text.matchAll(new RegExp(start + phrase + end, 'giu'))].map((m) => [m.index, m.index + m[0].length])
}

function exactly(text: string, find: string): [number, number][] {
  const out: [number, number][] = []
  const [where, what] = [text.toLowerCase(), find.toLowerCase()]
  // Some letters change length in lower case. Then positions would be wrong, so nothing is claimed.
  if (!what || where.length !== text.length) return out
  for (let i = where.indexOf(what); i >= 0; i = where.indexOf(what, i + what.length)) out.push([i, i + what.length])
  return out
}

/** Where each whole link in a text stands, cut where the server cuts them. */
function linksIn(text: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>()
  for (const m of text.matchAll(/https?:\/\/(?:\[[0-9a-f:.]+\][^\s>"')\]<]*|[^\s>"')\]<]+)/gi)) {
    // Step by step, because a pattern for "dots at the end" takes far too long on a link made of dots.
    let end = m[0].length
    while (end && '.,;'.includes(m[0][end - 1])) end--
    const url = m[0].slice(0, end)
    out.set(url, [...(out.get(url) ?? []), [m.index, m.index + end]])
  }
  return out
}
interface Links {
  body: ReturnType<typeof linksIn>
  html: ReturnType<typeof linksIn>
}

/** The checks skip these words in a legal footer, so with two of them it is not certain which one counted. */
const FOOTER = new Set(['confidential', 'immediately'])
const FOOTER_CODES = new Set(['urgency', 'pressure_secrecy', 'time_pressure'])

type Place = [part: Part, from: number, to: number]

/** Where a finding's words stand. Anything that is not certain is left out. */
function places(email: ParsedEmail, links: Links, code: string, part: string, find: string): Place[] {
  const all = (name: Part, found: [number, number][]) => found.map(([a, b]): Place => [name, a, b])
  const only = (found: Place[]) => (found.length === 1 ? found : [])
  switch (part) {
    case 'from': {
      const addresses = exactly(email.sender, email.address)
      const bracketed = addresses.filter(([a, b]) => email.sender[a - 1] === '<' && email.sender[b] === '>')
      const sent = addresses.length === 1 ? addresses[0] : bracketed.length === 1 ? bracketed[0] : null
      // The domain can also stand in the sender's name. Only the one that sent the message is meant.
      if (find === email.domain) {
        if (!sent) return []
        const from = email.sender.lastIndexOf('@', sent[1] - 1) + 1
        const same = from > sent[0] && email.sender.slice(from, from + find.length).toLowerCase() === find.toLowerCase()
        return same ? [['from', from, from + find.length]] : []
      }
      return only(all('from', exactly(email.sender, find)).filter(([, a, b]) => !sent || b <= sent[0] || a >= sent[1]))
    }
    case 'reply_to':
      return only(all('reply_to', exactly(email.reply_to, find)))
    case 'text': {
      const found = [
        ...all('subject', wordsIn(email.subject, find)),
        ...all('body', wordsIn(email.body, find)),
        ...all('html', wordsIn(email.html_body, find)),
      ]
      if (!FOOTER_CODES.has(code) || !FOOTER.has(find)) return found
      return bodyCut(email) || htmlCut(email) ? [] : only(found)
    }
    case 'link':
      return [
        ...all('body', links.body.get(find) ?? []),
        ...all('html', links.html.get(find) ?? []),
        ...only(email.links.flatMap((l, i): Place[] => (l === find ? [[`link-${i}`, 0, l.length]] : []))),
      ]
    case 'attachment':
      return only(email.attachments.flatMap((a, i): Place[] => (a === find ? [[`attachment-${i}`, 0, a.length]] : [])))
    default:
      return []
  }
}

const RANK = { strong: 0, weak: 1, info: 2, safe: 3 }

/** Numbers the findings in the order the checks reported them, and marks only what they certainly point to. */
export function buildEvidence(email: ParsedEmail, findings: Finding[]): Evidence {
  const parts: Evidence['parts'] = {}
  const maps: Partial<Record<Part, (i: number) => number>> = {}
  const links: Links = { body: linksIn(email.body), html: linksIn(email.html_body) }
  const add = (name: Part, text: string, whole = false) => {
    const safe = safeText(text, whole)
    parts[name] = { text: safe.text, spans: [] }
    maps[name] = safe.at
  }
  // A pin goes to the first of these that is marked. The subject comes late, so its line stays readable.
  add('from', email.sender)
  add('reply_to', email.reply_to)
  add('body', email.body)
  add('html', email.html_body)
  add('subject', email.subject)
  email.links.forEach((l, i) => add(`link-${i}`, l, true))
  email.attachments.forEach((a, i) => add(`attachment-${i}`, a))

  const groups = new Map<string, Finding[]>()
  const clear: Finding[] = []
  const seen = new Set<string>()
  for (const f of findings) {
    if (seen.has(f.code + f.text)) continue
    seen.add(f.code + f.text)
    if (f.level === 'safe') {
      clear.push(f)
      continue
    }
    const key = f.spots.length ? JSON.stringify(f.spots) : `${f.code} ${f.text}`
    groups.set(key, [...(groups.get(key) ?? []), f])
  }

  const pins: Evidence['pins'] = {}
  const order = Object.keys(parts) as Part[]
  const exhibits = [...groups].map(([key, group], i): Exhibit => {
    const n = i + 1
    const found = group[0].spots.flatMap(([part, find]) => places(email, links, group[0].code, part, find))
    // "gift card" and "gift cards" are one place, not two.
    for (const [part, a, b] of found.sort((x, y) => x[1] - y[1])) {
      const { spans } = parts[part]!
      const span = { from: maps[part]!(a), to: maps[part]!(b), n }
      const last = spans.at(-1)
      if (last?.n === n && span.from < last.to) last.to = Math.max(last.to, span.to)
      else spans.push(span)
    }
    const first = order.find((p) => found.some(([part]) => part === p))
    if (first) pins[n] = first
    const top = [...group].sort((a, b) => RANK[a.level] - RANK[b.level])[0]
    return {
      n,
      key,
      level: top.level as Exhibit['level'],
      title: titleOf(top),
      findings: group,
      anchored: !!first,
      why: first ? '' : group[0].spots.length ? UNPLACED : (WHOLE[group[0].code] ?? 'This check has no single place to mark.'),
    }
  })
  return { exhibits, clear, parts, pins }
}

export interface Segment {
  text: string
  /** The evidence that marks this piece. */
  ns: number[]
  /** Pins that stand right after it. */
  pins: number[]
}

/** Cuts a part at the edges of its marks, which may overlap. Joined together, the pieces are the whole text again. */
export function segments(text: string, spans: Span[], pinned: number[]): Segment[] {
  const edges = [...new Set([0, text.length, ...spans.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b)
  const pinAt = new Map<number, number[]>()
  for (const n of pinned) {
    const own = spans.filter((s) => s.n === n)
    if (!own.length) continue
    const end = own.reduce((a, b) => (b.from < a.from ? b : a)).to
    pinAt.set(end, [...(pinAt.get(end) ?? []), n])
  }
  return edges.slice(1).map((to, i) => ({
    text: text.slice(edges[i], to),
    ns: spans.filter((s) => s.from <= edges[i] && s.to >= to).map((s) => s.n),
    pins: pinAt.get(to) ?? [],
  }))
}

export const two = (n: number): string => String(n).padStart(2, '0')
