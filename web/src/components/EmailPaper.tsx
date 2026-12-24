import { type ReactNode, useMemo } from 'react'
import { defang } from '../lib/format'
import { markText } from '../lib/timeline'
import type { Decision, Finding, ParsedEmail, Verdict } from '../lib/types'

type Spot = { find: string; level: 'strong' | 'weak' | 'info'; why: string; words?: boolean }

export const safeLinks = (text: string) => text.replace(/https?:\/\/\S+/gi, defang)

function Marked({ text, spots }: { text: string; spots: Spot[] }) {
  return markText(text, spots).map((p, i) =>
    p.level ? (
      <mark key={i} className={`spot spot-${p.level}`} title={p.why}>
        {p.text}
      </mark>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  )
}

const COLOR: Record<Verdict, string> = {
  Phishing: 'text-phishing',
  Suspicious: 'text-suspicious',
  Legitimate: 'text-legitimate',
}

/** A postal cancellation: the ring is pressed on, then the waves are drawn across. */
export function Cancellation({ verdict, date }: { verdict: Verdict; date: Date }) {
  const wave = (y: number) => `M88 ${y}c8-7 14-7 22 0s14 7 22 0 14-7 22 0 14 7 22 0 14-7 22 0 14 7 22 0`
  return (
    <svg
      viewBox="0 0 224 96"
      className={`h-24 w-56 max-w-full -rotate-3 mix-blend-multiply ${COLOR[verdict]}`}
      role="img"
      aria-label={`Verdict: ${verdict}`}
    >
      {[26, 40, 54, 68].map((y, i) => (
        <path
          key={y}
          d={wave(y)}
          pathLength={1}
          className="cancel-wave"
          style={{ animationDelay: `${180 + i * 60}ms` }}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
        />
      ))}
      <g className="cancel-ring" fill="currentColor" textAnchor="middle">
        <circle cx="47" cy="48" r="44" fill="none" stroke="currentColor" strokeWidth="3" />
        <circle cx="47" cy="48" r="38" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <text x="47" y="32" fontSize="9.5" fontWeight="600">
          PhishGuard
        </text>
        <text x="47" y="53" fontSize="13.5" fontWeight="800">
          {verdict}
        </text>
        <text x="47" y="70" fontSize="9.5" fontWeight="600">
          {date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
        </text>
      </g>
    </svg>
  )
}

interface Props {
  email: ParsedEmail
  findings: Finding[]
  decision: Decision | null
  date: Date
  /** What to say where the verdict will land. */
  waiting: string
  /** The agent is working on it right now. */
  live: boolean
}

const Cut = ({ children }: { children: ReactNode }) => <p className="mt-2 text-sm text-ink-2">{children}</p>

/** The email as evidence. Every value is plain text: no HTML, images, links or attachments are used. */
export function EmailPaper({ email, findings, decision, date, waiting, live }: Props) {
  const spots = useMemo(() => {
    const all: Record<string, Spot[]> = { from: [], reply_to: [], text: [], link: [], attachment: [] }
    for (const f of findings) {
      if (f.level === 'safe') continue
      for (const [part, find] of f.spots) all[part]?.push({ find: part === 'link' ? defang(find) : find, level: f.level, why: f.text, words: part === 'text' })
    }
    return all
  }, [findings])

  // Links in the body are shown unclickable, and marked when a check named them.
  const inBody = [...spots.link, ...spots.text]
  const marked = findings.some((f) => f.level !== 'safe' && f.spots.length > 0)
  const noted = findings.some((f) => f.level === 'info' && f.spots.length > 0)

  return (
    <article aria-label="The email being investigated" className="sheet mx-auto max-w-3xl rounded-sm">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line p-5 sm:p-6">
        <h1 className="min-w-0 flex-[1_1_16rem] text-2xl font-bold break-words">
          {email.subject ? <Marked text={email.subject} spots={spots.text} /> : 'No subject'}
        </h1>
        <div className="flex min-h-24 items-center">
          {decision?.verdict ? (
            <Cancellation key={decision.verdict} verdict={decision.verdict} date={date} />
          ) : (
            <p className="grid h-20 w-36 place-items-center border-2 border-dashed border-line p-2 text-center text-sm text-ink-2">
              {waiting}
            </p>
          )}
        </div>
      </header>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-b border-line px-5 py-4 sm:px-6">
        <dt className="text-ink-2">From</dt>
        <dd className="min-w-0 font-mono break-words">
          {email.sender ? <Marked text={email.sender} spots={spots.from} /> : 'No readable sender'}
        </dd>
        {email.reply_to && (
          <>
            <dt className="text-ink-2">Reply to</dt>
            <dd className="min-w-0 font-mono break-words">
              <Marked text={email.reply_to} spots={spots.reply_to} />
            </dd>
          </>
        )}
        <dt className="text-ink-2">To</dt>
        <dd className="min-w-0 font-mono break-words">{email.to || 'Not readable'}</dd>
        {email.date && (
          <>
            <dt className="text-ink-2">Date</dt>
            <dd className="min-w-0">{email.date}</dd>
          </>
        )}
      </dl>

      <div className="px-5 py-6 sm:px-6">
        <p className="max-w-[72ch] whitespace-pre-wrap break-words lg:text-[0.95rem] 2xl:text-base">
          {email.body ? (
            <Marked text={safeLinks(email.body)} spots={inBody} />
          ) : (
            <span className="text-ink-2">This email has no readable text.</span>
          )}
        </p>
        {email.body_length > email.body.length && (
          <Cut>
            Only the first {email.body.length.toLocaleString('en')} of {email.body_length.toLocaleString('en')} characters are
            shown. The checks read all of them.
          </Cut>
        )}
        {email.unreadable.length > 0 && (
          <p className="mt-4 border-l-4 border-suspicious pl-3">
            Could not be read: {email.unreadable.join(', ')}. The checks take that into account.
          </p>
        )}
      </div>

      {email.html_body && (
        <section className="border-t border-line px-5 py-5 sm:px-6">
          <h2 className="font-semibold">
            {email.html_differs ? 'The HTML version says something else' : 'Only in the HTML version'}
          </h2>
          <p className="max-w-[60ch] text-ink-2">
            Emails can carry two versions of their text. Most mail apps show this one. It is plain text here.
          </p>
          <p className="mt-3 max-w-[72ch] whitespace-pre-wrap break-words lg:text-[0.95rem] 2xl:text-base">
            <Marked text={safeLinks(email.html_body)} spots={inBody} />
          </p>
        </section>
      )}

      {(email.links.length > 0 || email.attachments.length > 0) && (
        <div className="grid gap-4 border-t border-line px-5 py-4 sm:px-6">
          {email.links.length > 0 && (
            <div>
              <h2 className="font-semibold">Links, made safe to read</h2>
              <ul className="mt-1 grid gap-1 font-mono text-[0.95rem]">
                {email.links.map((link) => (
                  <li key={link} className="break-all">
                    <Marked text={defang(link)} spots={spots.link} />
                  </li>
                ))}
              </ul>
              {email.link_count > email.links.length && (
                <Cut>And {email.link_count - email.links.length} more, which the checks also read.</Cut>
              )}
            </div>
          )}
          {email.attachments.length > 0 && (
            <div>
              <h2 className="font-semibold">Attachments, names only</h2>
              <ul className="mt-1 grid gap-1 font-mono text-[0.95rem]">
                {email.attachments.map((name, i) => (
                  <li key={i} className="break-all">
                    <Marked text={name} spots={spots.attachment} />
                  </li>
                ))}
              </ul>
              {email.attachment_count > email.attachments.length && (
                <Cut>And {email.attachment_count - email.attachments.length} more, which the checks also read.</Cut>
              )}
            </div>
          )}
        </div>
      )}

      <footer className="border-t border-line px-5 py-3 text-sm text-ink-2 sm:px-6">
        {marked ? (
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            <span>
              <span className="spot spot-strong text-ink">Solid line</span> strong sign
            </span>
            <span>
              <span className="spot spot-weak text-ink">Dashed line</span> weak sign
            </span>
            {noted && (
              <span>
                <span className="spot spot-info text-ink">Dotted line</span> worth knowing, not a sign by itself
              </span>
            )}
          </span>
        ) : (
          <>Shown as plain text{email.body_from_html ? ', converted from HTML' : ''}. Links and images are never opened.</>
        )}
      </footer>
      {live && <div className="beam" aria-hidden="true" />}
    </article>
  )
}
