import { memo, type ReactNode } from 'react'
import { bodyCut, type Evidence, htmlCut, plain, size } from '../lib/evidence'
import type { Decision, ParsedEmail, Verdict } from '../lib/types'
import { Marked } from './Marked'

const COLOR: Record<Verdict, string> = {
  Phishing: 'text-phishing',
  Suspicious: 'text-suspicious',
  Legitimate: 'text-legitimate',
}

function Stamp({ verdict, date }: { verdict: Verdict; date: Date }) {
  return (
    <p className={`stamp shrink-0 px-3 py-1 text-center font-mono leading-tight ${COLOR[verdict]}`}>
      <span className="sr-only">Verdict: </span>
      <strong className="block text-lg">{verdict}</strong>
      <span className="block text-xs">
        {date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
      </span>
    </p>
  )
}

interface Props {
  email: ParsedEmail
  evidence: Evidence
  selected: number
  onPin: (n: number) => void
  decision: Decision | null
  date: Date
  /** The agent is working on it right now. */
  live: boolean
}

const Cut = ({ children }: { children: ReactNode }) => <p className="mt-2 text-sm text-ink-2">{children}</p>

/** The email as evidence. Every value is plain text: no HTML, images, links or attachments are used. */
export const EmailPaper = memo(function EmailPaper({ email, evidence, selected, onPin, decision, date, live }: Props) {
  const mark = { evidence, selected, onPin }
  const levels = new Set(evidence.exhibits.filter((e) => e.anchored).map((e) => e.level))

  return (
    <article aria-labelledby="message-subject" className="sheet mx-auto max-w-3xl">
      <header className="border-b border-line bg-panel px-4 pt-3 pb-4 sm:px-6">
        <p className="kicker flex justify-between gap-4">
          <span>Reported message</span>
          <span>Plain text</span>
        </p>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <h2 id="message-subject" className="display min-w-0 flex-[1_1_14rem] text-[1.7rem] break-words sm:text-[2rem]">
            {email.subject ? <Marked part="subject" {...mark} /> : 'No subject'}
          </h2>
          {decision?.verdict && <Stamp key={decision.verdict} verdict={decision.verdict} date={date} />}
        </div>
      </header>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-b border-line px-4 py-4 sm:px-6">
        <dt className="text-ink-2">From</dt>
        <dd className="min-w-0 font-mono wrap-anywhere">
          {email.sender ? <Marked part="from" {...mark} /> : 'No readable sender'}
        </dd>
        {email.reply_to && (
          <>
            <dt className="text-ink-2">Reply to</dt>
            <dd className="min-w-0 font-mono wrap-anywhere">
              <Marked part="reply_to" {...mark} />
            </dd>
          </>
        )}
        <dt className="text-ink-2">To</dt>
        <dd className="min-w-0 font-mono wrap-anywhere">{plain(email.to) || 'Not readable'}</dd>
        {email.date && (
          <>
            <dt className="text-ink-2">Date</dt>
            <dd className="min-w-0">{plain(email.date)}</dd>
          </>
        )}
      </dl>

      <div className="px-4 py-6 sm:px-6">
        <p className="max-w-[72ch] leading-[1.7] whitespace-pre-wrap wrap-anywhere">
          {email.body ? (
            <Marked part="body" {...mark} />
          ) : (
            <span className="text-ink-2">This email has no readable text.</span>
          )}
        </p>
        {bodyCut(email) && (
          <Cut>
            Only the first {size(email.body).toLocaleString('en')} of {email.body_length.toLocaleString('en')} characters are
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
        <section className="border-t border-line px-4 py-5 sm:px-6">
          <h3 className="font-semibold">
            {email.html_differs ? 'The HTML version says something else' : 'Only in the HTML version'}
          </h3>
          <p className="max-w-[60ch] text-ink-2">
            Emails can carry two versions of their text. Most mail apps show this one. It is plain text here.
          </p>
          <p className="mt-3 max-w-[72ch] leading-[1.7] whitespace-pre-wrap wrap-anywhere">
            <Marked part="html" {...mark} />
          </p>
          {htmlCut(email) && <Cut>Only the start of this version is shown. The checks read all of it.</Cut>}
        </section>
      )}

      {(email.links.length > 0 || email.attachments.length > 0) && (
        <div className="grid gap-4 border-t border-line px-4 py-4 sm:px-6">
          {email.links.length > 0 && (
            <div>
              <h3 className="font-semibold">Links, made safe to read</h3>
              <ul className="mt-1 grid gap-1 font-mono text-[0.95rem]">
                {email.links.map((_, i) => (
                  <li key={i} className="break-all">
                    <Marked part={`link-${i}`} {...mark} />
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
              <h3 className="font-semibold">Attachments, names only</h3>
              <ul className="mt-1 grid gap-1 font-mono text-[0.95rem]">
                {email.attachments.map((_, i) => (
                  <li key={i} className="break-all">
                    <Marked part={`attachment-${i}`} {...mark} />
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

      <footer className="border-t border-line bg-panel px-4 py-3 text-sm text-ink-2 sm:px-6">
        <p>Links and images stay disabled{email.body_from_html ? '. This text was converted from HTML' : ''}.</p>
        {levels.size > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
            {levels.has('strong') && (
              <span>
                <span className="spot spot-strong text-ink">Solid line</span> strong sign
              </span>
            )}
            {levels.has('weak') && (
              <span>
                <span className="spot spot-weak text-ink">Dashed line</span> weak sign
              </span>
            )}
            {levels.has('info') && (
              <span>
                <span className="spot spot-info text-ink">Dotted line</span> worth knowing, not a sign by itself
              </span>
            )}
          </p>
        )}
      </footer>
      {live && <div className="beam" aria-hidden="true" />}
    </article>
  )
})
