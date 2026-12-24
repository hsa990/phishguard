import { useSyncExternalStore } from 'react'
import { addEvent } from './timeline'
import type { AuditEntry, Case, Draft, Effect, Finding, ParsedEmail, PlanRow, Run, Ticket } from './types'

const KEY = 'phishguard.v1'
export const MAX_EMAILS = 40
export const MAX_EMAIL_BYTES = 256 * 1024

const files = import.meta.glob('../../samples/*.eml', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>
const SAMPLES = Object.fromEntries(Object.entries(files).map(([path, raw]) => [path.split('/').pop()!, raw]))

export type Folder = 'inbox' | 'quarantine' | 'cleared'

export interface Mail {
  raw: string
  folder: Folder
  added: boolean
  reason?: string
}

/** Everything one visitor has. It lives in this browser and nowhere else. */
export interface Saved {
  /** Changes with every reset, so that another open tab knows its own copy is out of date. */
  epoch?: string
  emails: Record<string, Mail>
  tickets: Ticket[]
  drafts: Draft[]
  blocklist: string[]
  cases: Case[]
  audit: AuditEntry[]
  applied: string[]
  runs: Record<string, Run>
}

export interface Plan {
  status: 'loading' | 'ready' | 'error'
  rows: PlanRow[]
  parsed: Record<string, ParsedEmail>
  /** What the fixed checks behind the order found in each email. */
  findings: Record<string, Finding[]>
  message: string
}

export interface State extends Saved {
  plan: Plan
  storageFull: boolean
  /** Emails that another open tab is investigating now. */
  elsewhere: string[]
}

/** Nothing has been read yet. After a reset, an old email must not stand in for a new one with its name. */
const UNREAD: Plan = { status: 'loading', rows: [], parsed: {}, findings: {}, message: '' }

function fresh(epoch = ''): Saved {
  return {
    epoch,
    emails: Object.fromEntries(
      Object.entries(SAMPLES).map(([name, raw]) => [name, { raw, folder: 'inbox' as const, added: false }]),
    ),
    tickets: [],
    drafts: [],
    blocklist: [],
    cases: [],
    audit: [],
    applied: [],
    runs: {},
  }
}

/** A run whose page closed in the middle of a request. Its last checkpoint is still good. */
function cutOff(run: Run): Run {
  return { ...run, status: run.tokenKind === 'approval' ? 'waiting' : 'paused' }
}

/** Saved data can be old or edited by hand, so the shape is checked before it is used. */
export function readSaved(text: string | null, keepRunning = false): Saved | null {
  if (!text) return null
  try {
    const s = JSON.parse(text)
    const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
    if (!isRecord(s) || !isRecord(s.emails) || !isRecord(s.runs)) return null
    for (const list of ['tickets', 'drafts', 'blocklist', 'cases', 'audit', 'applied']) {
      if (!Array.isArray(s[list])) return null
    }
    for (const mail of Object.values(s.emails)) {
      if (!isRecord(mail) || typeof mail.raw !== 'string') return null
      if (!['inbox', 'quarantine', 'cleared'].includes(mail.folder as string)) return null
    }
    for (const [name, run] of Object.entries(s.runs as Record<string, Run>)) {
      if (!isRecord(run) || !Array.isArray(run.events) || !isRecord(run.inputs)) return null
      if (run.status === 'running' && !keepRunning) (s.runs as Record<string, Run>)[name] = cutOff(run)
    }
    return s as unknown as Saved
  } catch {
    return null
  }
}

type Table<T> = Record<string, T>

/**
 * Two tabs can change the same records. What this tab changed since `base`, the last copy both agreed on, is kept,
 * and everything else is taken from the other tab. A reset replaces everything. `own` are the runs this tab is
 * working on, which no other tab may change.
 */
export function mergeSaved(base: Saved, mine: Saved, theirs: Saved, own: ReadonlySet<string> = new Set()): Saved {
  if ((mine.epoch ?? '') !== (base.epoch ?? '')) return mine
  if ((theirs.epoch ?? '') !== (base.epoch ?? '')) return theirs
  const table = <T>(b: Table<T>, m: Table<T>, t: Table<T>, keep?: ReadonlySet<string>): Table<T> => {
    const out = { ...t }
    for (const key of Object.keys(m)) if (m[key] !== b[key] || keep?.has(key)) out[key] = m[key]
    return out
  }
  // These lists only ever grow at the end.
  const list = <T>(b: T[], m: T[], t: T[]): T[] => {
    const known = new Set([...b, ...t])
    const added = m.filter((x) => !known.has(x))
    return added.length ? [...t, ...added] : t
  }
  return {
    epoch: mine.epoch,
    emails: table(base.emails, mine.emails, theirs.emails),
    runs: table(base.runs, mine.runs, theirs.runs, own),
    tickets: list(base.tickets, mine.tickets, theirs.tickets),
    drafts: list(base.drafts, mine.drafts, theirs.drafts),
    blocklist: list(base.blocklist, mine.blocklist, theirs.blocklist),
    cases: list(base.cases, mine.cases, theirs.cases).slice(-100),
    audit: list(base.audit, mine.audit, theirs.audit),
    applied: list(base.applied, mine.applied, theirs.applied),
  }
}

export const RUN_LOCK = 'phishguard.run.'
/** Runs this tab is working on. */
export const ownRuns = new Set<string>()
const locks = typeof navigator === 'undefined' ? undefined : navigator.locks

function read(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null // storage is switched off in this browser
  }
}

let text = read()
// The last copy that this tab and the saved data agreed on.
let base: Saved = readSaved(text, !!locks) ?? fresh()

let state: State = {
  ...base,
  plan: UNREAD,
  storageFull: false,
  elsewhere: [],
}
const listeners = new Set<() => void>()
let saving: ReturnType<typeof setTimeout> | undefined
let looking: ReturnType<typeof setTimeout> | undefined
let other = { reset: () => {}, sorted: () => {} }

/** What to do when another tab resets the demo, or changes what the inbox order depends on. */
export function onOtherTab(handlers: typeof other): void {
  other = handlers
}

function savedPart(s: State): Saved {
  const { plan: _plan, storageFull: _full, elsewhere: _elsewhere, ...saved } = s
  return saved
}

function tell() {
  listeners.forEach((l) => l())
}

/** Takes in what another tab has saved since this one last looked. */
function sync(): void {
  const now = read()
  if (now === text) return
  text = now
  const theirs = readSaved(now, !!locks)
  if (!theirs) return
  const mine = savedPart(state)
  const merged = mergeSaved(base, mine, theirs, ownRuns)
  state = { ...state, ...merged, ...(merged === theirs && { plan: UNREAD }) }
  base = theirs
  // Only now: stopping a run saves, and the old records must not be written back over the reset.
  if (merged === theirs) other.reset()
  tell()
  const order = (s: Saved) => JSON.stringify([Object.keys(s.emails), s.cases.length, s.blocklist])
  if (order(mine) !== order(merged)) other.sorted()
}

/** Finds out which runs other tabs are working on. A run nobody is working on was cut off. */
export async function settleRuns(): Promise<void> {
  if (!locks) return
  const held = (await locks.query()).held ?? []
  const elsewhere = held
    .map((l) => l.name ?? '')
    .filter((n) => n.startsWith(RUN_LOCK))
    .map((n) => n.slice(RUN_LOCK.length))
    .filter((email) => !ownRuns.has(email))
  // A tab that stops or crashes tells nobody, so keep looking for as long as one is at work.
  clearTimeout(looking)
  if (elsewhere.length) looking = setTimeout(() => void settleRuns(), 1500)
  const lost = Object.values(state.runs).filter(
    (r) => r.status === 'running' && !ownRuns.has(r.email) && !elsewhere.includes(r.email),
  )
  if (elsewhere.join() === state.elsewhere.join() && !lost.length) return
  setState((s) => ({
    elsewhere,
    ...(lost.length ? { runs: { ...s.runs, ...Object.fromEntries(lost.map((r) => [r.email, cutOff(r)])) } } : {}),
  }))
}

function save() {
  clearTimeout(saving)
  saving = undefined
  sync()
  const saved = savedPart(state)
  const next = JSON.stringify(saved)
  let full = false
  try {
    localStorage.setItem(KEY, next)
    text = next
    base = saved
  } catch {
    full = true
  }
  if (state.storageFull !== full) {
    state = { ...state, storageFull: full }
    tell()
  }
}

export function getState(): State {
  return state
}

const NOT_SAVED = ['plan', 'storageFull', 'elsewhere']

export function setState(change: (s: State) => Partial<State>, now = false): void {
  const part = change(state)
  state = { ...state, ...part }
  tell()
  if (Object.keys(part).every((key) => NOT_SAVED.includes(key))) return
  // Events arrive quickly during a run. Decisions are written at once.
  if (now) save()
  else saving ??= setTimeout(save, 300)
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(state),
  )
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => saving && save())
  const look = () => {
    sync()
    void settleRuns()
  }
  window.addEventListener('storage', (e) => e.key === KEY && look())
  window.addEventListener('pageshow', look)
  window.addEventListener('focus', look)
}

export function log(email: string, text: string): AuditEntry {
  return { at: new Date().toISOString(), email, text }
}

/** Applies an approved action to this browser's records. The same action can never apply twice. */
export function applyEffect(s: Saved, e: Effect): Partial<Saved> {
  if (s.applied.includes(e.id)) return {}
  const applied = [...s.applied, e.id]
  const move = (folder: Folder, reason: string) =>
    s.emails[e.email] ? { ...s.emails, [e.email]: { ...s.emails[e.email], folder, reason } } : s.emails
  switch (e.kind) {
    case 'quarantine':
      return { applied, emails: move('quarantine', e.reason), audit: [...s.audit, log(e.email, `Quarantined. ${e.reason}`)] }
    case 'clear':
      return { applied, emails: move('cleared', e.reason), audit: [...s.audit, log(e.email, `Cleared. ${e.reason}`)] }
    case 'ticket':
      return {
        applied,
        tickets: [...s.tickets, e.ticket],
        cases: [...s.cases, e.case].slice(-100),
        audit: [
          ...s.audit,
          log(e.email, `Opened ${e.ticket.ticket_id}: ${e.ticket.verdict}, ${e.ticket.severity} severity. Case remembered.`),
        ],
      }
    case 'draft':
      return {
        applied,
        drafts: [...s.drafts, { ticket_id: e.ticket_id, to: e.to, subject: e.subject, text: e.text, email: e.email, at: e.at }],
        audit: [...s.audit, log(e.email, `Drafted a warning to ${e.to}. Not sent.`)],
      }
    case 'block':
      return {
        applied,
        blocklist: s.blocklist.includes(e.domain) ? s.blocklist : [...s.blocklist, e.domain],
        audit: [...s.audit, log(e.email, `Blocked ${e.domain}.`)],
      }
  }
}

export function patchRun(email: string, change: (r: Run) => Partial<Run>, now = false): void {
  setState((s) => (s.runs[email] ? { runs: { ...s.runs, [email]: { ...s.runs[email], ...change(s.runs[email]) } } } : {}), now)
}

export { addEvent }

/** Adds an uploaded or pasted email and returns its file name. */
export function addEmail(raw: string): string {
  const names = new Set(Object.keys(state.emails))
  let i = 1
  while (names.has(`added-${i}.eml`)) i++
  const name = `added-${i}.eml`
  setState(
    (s) => ({
      emails: { ...s.emails, [name]: { raw, folder: 'inbox', added: true } },
      audit: [...s.audit, log(name, 'Added to the inbox.')],
    }),
    true,
  )
  return name
}

export function resetDemo(): void {
  setState(() => ({ ...fresh(`${Date.now()}.${Math.random()}`), plan: UNREAD }), true)
}
