import { type ReactNode, useEffect, useState } from 'react'
import { Button, Empty, SeverityMark, VerdictMark } from '../components/ui'
import { plain } from '../lib/evidence'
import { dateTime, ticketsToCsv, timeLeft } from '../lib/format'
import { type Folder, useStore } from '../lib/store'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** How much of the response time has passed, in percent. */
function used(opened: string, due: string, now: number): number {
  const from = Date.parse(opened)
  const share = (now - from) / (Date.parse(due) - from)
  return Number.isFinite(share) ? Math.round(Math.min(Math.max(share, 0), 1) * 100) : 0
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-11 min-w-0">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 id={id} className="display text-3xl">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

function Moved({ folder, empty }: { folder: Folder; empty: string }) {
  const emails = useStore((s) => s.emails)
  const parsed = useStore((s) => s.plan.parsed)
  const rows = Object.entries(emails).filter(([, m]) => m.folder === folder)
  if (!rows.length) return <Empty title={empty}>Approved decisions show up here.</Empty>
  return (
    <ul className="border-t border-line">
      {rows.map(([name, mail]) => (
        <li key={name} className="border-b border-line bg-panel px-4 py-3">
          <a href={`#/email/${name}`} className="font-semibold wrap-anywhere text-lime underline underline-offset-4">
            {plain(parsed[name]?.subject ?? '') || name}
          </a>
          <p className="font-mono text-[0.95rem] break-all text-ink-2">{parsed[name]?.address}</p>
          {mail.reason && <p className="mt-1 wrap-anywhere">{plain(mail.reason)}</p>}
        </li>
      ))}
    </ul>
  )
}

export function Results() {
  const tickets = useStore((s) => s.tickets)
  const drafts = useStore((s) => s.drafts)
  const blocklist = useStore((s) => s.blocklist)
  const audit = useStore((s) => s.audit)
  const cases = useStore((s) => s.cases)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const byDue = [...tickets].sort((a, b) => a.sla_due.localeCompare(b.sla_due))

  return (
    <div className="mx-auto w-full max-w-[84rem] px-4 py-8 sm:px-8 sm:py-10">
      <h1 className="text-5xl sm:text-6xl">Results</h1>
      <p className="mt-4 max-w-[65ch] text-ink-2">
        Everything here was approved by you and is kept in this browser only. No email was sent, moved or blocked in the real
        world.
      </p>

      <Section
        id="tickets"
        title="Tickets"
        aside={
          tickets.length > 0 && (
            <Button onClick={() => download('phishguard-tickets.csv', ticketsToCsv(tickets))}>Export as CSV</Button>
          )
        }
      >
        {byDue.length === 0 ? (
          <Empty title="No tickets yet">Investigate an email and approve its ticket. The response time starts then.</Empty>
        ) : (
          <div className="overflow-x-auto border-t border-line" tabIndex={0} role="region" aria-label="Tickets table">
            <table className="w-full min-w-[52rem] border-collapse bg-panel text-left">
              <thead>
                <tr className="border-b border-line text-ink-2">
                  {['Ticket', 'Verdict', 'Severity', 'Subject and sender', 'Opened', 'Respond by'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {byDue.map((t) => {
                  const left = timeLeft(t.sla_due, now)
                  return (
                    <tr key={t.ticket_id} className="border-b border-line align-top">
                      <th scope="row" className="px-4 py-3 font-mono font-semibold whitespace-nowrap">
                        {t.ticket_id}
                      </th>
                      <td className="px-4 py-3">
                        <VerdictMark verdict={t.verdict} />
                      </td>
                      <td className="px-4 py-3">
                        <SeverityMark severity={t.severity} />
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <span className="block break-words">{t.subject || 'No subject'}</span>
                        <span className="block font-mono text-[0.95rem] break-all text-ink-2">{t.sender}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{dateTime(t.opened_at)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {dateTime(t.sla_due)}
                        <span className={`block ${left.late ? 'font-semibold text-phishing' : 'text-ink-2'}`}>{left.text}</span>
                        <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="mt-1.5 h-1 w-32" aria-hidden="true">
                          <path d="M0 2h100" stroke="var(--color-edge)" strokeWidth="4" />
                          <path d={`M0 2h${used(t.opened_at, t.sla_due, now)}`} stroke={left.late ? 'var(--color-phishing)' : 'var(--color-lime)'} strokeWidth="4" />
                        </svg>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="grid gap-x-10 md:grid-cols-2">
        <Section id="quarantined" title="Quarantined">
          <Moved folder="quarantine" empty="Nothing is in quarantine" />
        </Section>
        <Section id="cleared" title="Cleared">
          <Moved folder="cleared" empty="Nothing has been cleared" />
        </Section>
      </div>

      <Section id="drafts" title="Drafted warnings">
        {drafts.length === 0 ? (
          <Empty title="No warnings drafted">A warning can be drafted after a ticket is opened for a harmful email.</Empty>
        ) : (
          <ul className="border-t border-line">
            {drafts.map((d) => (
              <li key={d.ticket_id} className="border-b border-line bg-panel px-4 py-3">
                <details>
                  <summary className="flex min-h-11 flex-wrap items-center gap-x-4">
                    <span className="min-w-0 font-semibold wrap-anywhere text-lime underline underline-offset-4">{plain(d.subject)}</span>
                    <span className="min-w-0 font-mono text-[0.95rem] wrap-anywhere text-ink-2">{plain(d.to)}</span>
                    <span className="text-ink-2">Draft, not sent</span>
                  </summary>
                  <p className="mt-2 max-w-[80ch] border-l-4 border-line pl-4 wrap-anywhere whitespace-pre-wrap">{plain(d.text)}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="grid gap-x-10 md:grid-cols-2">
        <Section id="blocklist" title="Blocked senders">
          {blocklist.length === 0 ? (
            <Empty title="No sender is blocked">Ask for this when you start an investigation.</Empty>
          ) : (
            <ul className="border-t border-line">
              {blocklist.map((d) => (
                <li key={d} className="border-b border-line bg-panel px-4 py-3 font-mono break-all">
                  {d}
                </li>
              ))}
            </ul>
          )}
        </Section>
          <Section id="memory" title="Remembered cases">
            {cases.length === 0 ? (
              <Empty title="No cases remembered">Each ticket adds one. Later emails are compared with them.</Empty>
            ) : (
              <ul className="border-t border-line">
                {[...cases].reverse().map((c, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-4 border-b border-line bg-panel px-4 py-3">
                    <span className="font-mono break-all">{c.domain || 'unknown sender'}</span>
                    <VerdictMark verdict={c.verdict} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
      </div>

      <Section id="audit" title="Audit log">
        {audit.length === 0 ? (
          <Empty title="Nothing has happened yet">Every start, decision and action is written here with its time.</Empty>
        ) : (
          <ol className="max-h-[28rem] overflow-y-auto border-t border-line bg-panel" tabIndex={0} aria-label="Audit log">
            {[...audit].reverse().map((a, i) => (
              <li key={i} className="grid gap-x-5 border-b border-line px-4 py-2.5 sm:grid-cols-[8rem_7rem_1fr]">
                <time dateTime={a.at} className="text-ink-2 tabular-nums">
                  {dateTime(a.at)}
                </time>
                <span className="font-mono text-[0.95rem]">{a.email}</span>
                <span className="min-w-0 break-words">{a.text}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  )
}
