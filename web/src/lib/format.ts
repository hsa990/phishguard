import { plain } from './evidence'
import type { Args, Ticket } from './types'

/** Shows an address without leaving anything that can be clicked or auto-linked. */
export function defang(link: string): string {
  return link.replace(/^http/i, 'hxxp').replaceAll('.', '[.]')
}

/** Starts a finding like a sentence. A link quoted from the email is made safe to read. */
export const sentence = (text: string): string => plain(text.charAt(0).toUpperCase() + text.slice(1))

export function dateTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export function timeLeft(iso: string, now = Date.now()): { text: string; late: boolean } {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60000)
  const size = Math.abs(minutes)
  const text = size < 60 ? `${size} min` : size < 48 * 60 ? `${Math.round(size / 60)} h` : `${Math.round(size / 1440)} days`
  return minutes < 0 ? { text: `${text} overdue`, late: true } : { text: `${text} left`, late: false }
}

export const TOOL_LABEL: Record<string, string> = {
  read_email: 'Read the email',
  check_sender: 'Checked the sender',
  check_links: 'Checked links and wording',
  check_identity: 'Checked identity and request',
  check_history: 'Checked sender history',
  recall_similar_cases: 'Recalled similar cases',
  bec_playbook: 'Opened the CEO fraud playbook',
  credential_harvesting_playbook: 'Opened the credential theft playbook',
  decide_verdict: 'Decided the verdict',
  escalate_to_senior: 'Asked the senior analyst',
}

interface ActionWords {
  ask: string
  approve: string
  done: string
  denied: string
  effect: (a: Args) => string
}

export const ACTION: Record<string, ActionWords> = {
  quarantine_email: {
    ask: 'Quarantine this email?',
    approve: 'Approve quarantine',
    done: 'Email quarantined',
    denied: 'Quarantine denied',
    effect: () => 'It moves out of the inbox. Nothing is deleted.',
  },
  clear_email: {
    ask: 'Clear this email?',
    approve: 'Approve clearing',
    done: 'Email cleared',
    denied: 'Clearing denied',
    effect: () => 'It moves to the cleared folder as safe.',
  },
  open_ticket: {
    ask: 'Open a ticket?',
    approve: 'Approve ticket',
    done: 'Ticket opened',
    denied: 'Ticket denied',
    effect: () => 'The case is also remembered, so later emails can be compared with it.',
  },
  draft_user_warning: {
    ask: 'Draft a warning to the recipient?',
    approve: 'Approve draft',
    done: 'Warning drafted',
    denied: 'Draft denied',
    effect: (a) => `A draft to ${a.recipient} is saved. It is never sent.`,
  },
  block_sender: {
    ask: 'Block this sender?',
    approve: 'Approve block',
    done: 'Sender blocked',
    denied: 'Block denied',
    effect: (a) => `Future emails from ${a.domain} are treated as high risk.`,
  },
}

/** A spreadsheet runs a cell that starts with = + - or @, so those are made plain text. */
function cell(value: string): string {
  const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

export function ticketsToCsv(tickets: Ticket[]): string {
  const columns: (keyof Ticket)[] = [
    'ticket_id',
    'status',
    'verdict',
    'severity',
    'sender',
    'subject',
    'indicators',
    'email_file',
    'opened_at',
    'sla_due',
  ]
  const rows = [columns.join(','), ...tickets.map((t) => columns.map((c) => cell(String(t[c]))).join(','))]
  return '\ufeff' + rows.join('\r\n') + '\r\n' // the first character tells Excel this is UTF-8
}

/** The server names the estimate's reasons briefly. These are the same reasons in plain words. */
const REASON: Record<string, string> = {
  blocklist: 'Sender is on your blocklist',
  'several senders': 'More than one sender address',
  'failed sender check': 'Failed a sender check',
  lookalike: 'Address imitates a known one',
  'resembles the trusted domain': 'Address imitates a known one',
  'shortened link': 'Shortened link hides its destination',
  'raw ip': 'Link to a bare IP address',
  'unencrypted http': 'Unencrypted link',
  urgency: 'Urgent wording',
  'not fully readable': 'Could not be read in full',
  'faked sender address': 'Sender name shows a different address',
  'free mail account': 'Claims a role from a free mail account',
  'reply-to points to': 'Replies go to another address',
  'asks for:': 'Asks for something sensitive',
  'domain previously confirmed phishing': 'Domain already confirmed as phishing',
}

export const reasonsInWords = (reasons: string[]): string[] => [
  ...new Set(reasons.map((r) => (Object.hasOwn(REASON, r) ? REASON[r] : r.charAt(0).toUpperCase() + r.slice(1)))),
]
