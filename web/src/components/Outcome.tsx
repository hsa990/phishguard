import { useEffect, useRef } from 'react'
import { plain } from '../lib/evidence'
import { ACTION } from '../lib/format'
import type { Finish } from '../lib/timeline'
import type { Args, Decision } from '../lib/types'
import { Button, focusIsFree, VerdictMark } from './ui'

const ARG_LABEL: Record<string, string> = {
  email_file: 'Email',
  reason: 'Reason',
  verdict: 'Verdict',
  severity: 'Severity',
  indicators: 'Signs',
  ticket_id: 'Ticket',
  recipient: 'To',
  domain: 'Domain',
}

interface ApprovalProps {
  name: string
  args: Args
  warnings: string[]
  busy: boolean
  /** Given in a recorded run, where the answer was made earlier. */
  recorded?: string
  onAnswer?: (decision: 'approve' | 'deny') => void
}

export function ApprovalCard({ name, args, warnings, busy, recorded, onAnswer }: ApprovalProps) {
  const words = ACTION[name]
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    // Only when nothing else is in use, so typing or reading elsewhere is not interrupted.
    if (!busy && focusIsFree()) box.current?.focus()
  }, [name, busy])

  // The next card takes this one's place, so the second click of a double click must not answer it unread.
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])
  const reply = (decision: 'approve' | 'deny') => {
    if (performance.now() - shownAt.current > 600) onAnswer?.(decision)
  }
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-labelledby="approval-title"
      className="enter border-t-2 border-lime bg-panel px-5 py-4 outline-none sm:px-7"
    >
      <p className="kicker text-lime">Proposed action</p>
      <h2 id="approval-title" tabIndex={-1} className="outline-none mt-0.5 text-xl font-bold tracking-tight">
        {words.ask}
      </h2>
      <p className="mt-0.5 text-ink-2 wrap-anywhere">{plain(words.effect(args))}</p>
      <dl className="mt-3 grid max-h-36 grid-cols-[auto_1fr] gap-x-4 gap-y-1 overflow-auto">
        {Object.entries(args).map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-ink-2">{ARG_LABEL[key] ?? key}</dt>
            <dd className="min-w-0 wrap-anywhere">{plain(String(value))}</dd>
          </div>
        ))}
      </dl>
      {warnings.map((w) => (
        <p key={w} className="mt-3 border-l-4 border-suspicious pl-3 font-semibold wrap-anywhere text-suspicious">
          Check this first: {plain(w)}
        </p>
      ))}
      {recorded ? (
        <p className="mt-4 font-semibold">{recorded}</p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button look="secondary" disabled={busy} onClick={() => reply('deny')}>
            Deny
          </Button>
          <Button look="primary" disabled={busy} onClick={() => reply('approve')}>
            {words.approve}
          </Button>
        </div>
      )}
    </section>
  )
}

const EDGE = { Phishing: 'border-phishing', Suspicious: 'border-suspicious', Legitimate: 'border-legitimate' }

const TITLE = {
  decided: 'Investigation finished',
  incomplete: 'Finished, with steps left undone',
  undecided: 'A person needs to look at this',
}

export function VerdictPanel({ finish, decision }: { finish: Finish; decision: Decision | null }) {
  const agreeing = decision?.verdict ? (decision.votes[decision.verdict] ?? 0) : 0
  const signs = (decision?.indicators ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
  return (
    <section aria-labelledby="verdict-title" className={`enter mb-6 border-l-[6px] bg-panel p-5 sm:p-6 ${decision?.verdict ? EDGE[decision.verdict] : 'border-ink-2'}`}>
      <h2 id="verdict-title" tabIndex={-1} className="text-ink-2 outline-none">
        {TITLE[finish.outcome]}
      </h2>
      {decision?.verdict ? (
        <>
          <p className="display mt-1 text-4xl sm:text-5xl">
            <VerdictMark verdict={decision.verdict} />
          </p>
          <p className="mt-2">
            {decision.severity} severity. {agreeing} of {decision.samples} samples agreed
            {finish.second_opinion ? ', with a second opinion from the senior analyst' : ''}.
          </p>
          {finish.escalated && finish.second_opinion === false && (
            <p className="mt-2">The senior analyst was asked too, but did not reach a verdict.</p>
          )}
          {decision.verifier_agrees === false && (
            <p className="mt-3 border-l-4 border-suspicious pl-3 font-semibold text-suspicious">
              The fixed rule check does not agree. {decision.verifier_note}
            </p>
          )}
          {decision.reasoning && <p className="mt-3 max-w-[65ch]">{decision.reasoning}</p>}
          {signs.length > 0 && (
            <>
              <h3 className="mt-4 font-semibold">Signs it relied on</h3>
              <ul className="mt-1 list-disc pl-5">
                {signs.map((s) => (
                  <li key={s} className="break-words">
                    {s}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p className="mt-2 max-w-[60ch]">
          The agent could not settle on a verdict, so it did not guess one.
          {Object.values(finish.actions).includes('executed') ? '' : ' Nothing was changed.'} Read the email yourself, or
          investigate it again.
        </p>
      )}
      {finish.unfinished.length > 0 && decision?.verdict && (
        <p className="mt-4">
          Not done: {finish.unfinished.map((t) => (ACTION[t]?.ask ?? t).replace('?', '').toLowerCase()).join(', ')}.
        </p>
      )}
      <p className="mt-4 text-sm text-ink-2">
        {finish.calls} model calls{finish.limit ? '. The run reached its limit' : ''}.
      </p>
    </section>
  )
}
