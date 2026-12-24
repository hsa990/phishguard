import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { EmailPaper } from '../components/EmailPaper'
import { ApprovalCard, VerdictPanel } from '../components/Outcome'
import { Timeline } from '../components/Timeline'
import { Track } from '../components/Track'
import { Button, focusIsFree, Notice } from '../components/ui'
import { ACTION, duration, TOOL_LABEL } from '../lib/format'
import { answer, continueRun, refreshPlan, restartRun, startRun, stopRun } from '../lib/run'
import { useStore } from '../lib/store'
import { buildView, collectFindings, type View } from '../lib/timeline'
import type { ParsedEmail, RunEvent } from '../lib/types'

/** Email names come from the address bar, so words such as "constructor" must not find anything. */
const pick = <T,>(table: Record<string, T>, name: string): T | undefined =>
  Object.hasOwn(table, name) ? table[name] : undefined

/** One short sentence per real step, for screen readers. */
function spoken(events: RunEvent[]): string {
  const e = events.findLast((x) => !['thinking', 'thought', 'tool_call'].includes(x.kind))
  switch (e?.kind) {
    case 'tool_result':
      return e.decision ? '' : (TOOL_LABEL[e.name] ?? '')
    case 'sample':
      return `Sample ${e.index}: ${e.verdict ?? 'unreadable'}`
    case 'vote':
      return e.verdict ? `The vote says ${e.verdict}` : 'The vote gave no verdict'
    case 'escalation_started':
      return 'Passed to the senior analyst'
    case 'approval':
      return `Your decision is needed. ${ACTION[e.name].ask}`
    case 'action_result':
      return e.approved ? ACTION[e.name].done : ACTION[e.name].denied
    case 'finished':
      return e.decision?.verdict ? `Finished. Verdict ${e.decision.verdict}` : 'Finished without a verdict'
    default:
      return ''
  }
}

interface StageProps {
  email: ParsedEmail
  name: string
  events: RunEvent[]
  view: View
  live: boolean
  date: Date
  heading: string
  /** Says on the phone's Agent tab what the agent needs. */
  tabNote?: string
  status: ReactNode
  intro?: ReactNode
  footer?: ReactNode
  /** Who answered the approvals. A recording may have been answered by a script. */
  approver?: string
}

/** The email on one side, the agent on the other. Used by live and recorded runs alike. */
export function Stage({ email, name, events, view, live, date, heading, tabNote, status, intro, footer, approver = 'a person' }: StageProps) {
  const [tab, setTab] = useState<'email' | 'agent'>('agent')
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [behind, setBehind] = useState(false)
  const findings = useMemo(() => collectFindings(events), [events])
  // The mark lands with the final decision, or once a person is asked to act on it.
  const settled = view.finished || view.items.some((i) => i.type === 'action')
  const decision = settled ? (view.finished ? view.finished.decision : view.decision) : null

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    if (follow.current) el.scrollTop = el.scrollHeight
    else setBehind(true)
  }, [events, live, footer])

  // The button that was used may be gone now. Focus moves on to what replaced it, never away from something in use.
  const done = !!view.finished
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current && focusIsFree())
      document.getElementById(done ? 'verdict-title' : 'agent-title')?.focus({ preventScroll: true })
    mounted.current = true
  }, [heading, done])

  return (
    <div className="flex flex-col lg:tall:h-[calc(100dvh-3.75rem)] lg:tall:min-h-0">
      <div className="flex border-b border-line bg-paper lg:hidden" role="group" aria-label="Choose what to show">
        {(['agent', 'email'] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={`min-h-12 flex-1 border-b-4 font-semibold ${tab === t ? 'border-postal' : 'border-transparent text-ink-2'}`}
          >
            {t === 'email' ? 'Email' : tabNote ? `Agent: ${tabNote}` : 'Agent'}
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-2">
        <div
          tabIndex={0}
          role="region"
          aria-label="Email"
          className={`min-h-0 overflow-y-auto bg-desk-2 p-3 sm:p-8 lg:block ${tab === 'email' ? '' : 'hidden'}`}
        >
          <EmailPaper
            email={email}
            findings={findings}
            decision={decision}
            date={date}
            waiting={events.length ? 'Verdict to come' : 'No verdict yet'}
            live={live}
          />
        </div>
        <section
          aria-label="Agent"
          className={`night min-h-0 flex-col border-line bg-night text-chalk lg:border-l tall:h-[calc(100dvh-8.7rem)] lg:flex lg:tall:h-auto ${tab === 'agent' ? 'flex' : 'hidden'}`}
        >
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-night-3 px-5 py-3 sm:px-7">
            <div>
              <h2 id="agent-title" tabIndex={-1} className="display text-lg font-bold outline-none">
                {heading}
              </h2>
              <p className="text-sm text-chalk-2">{name}</p>
            </div>
            {status}
          </header>
          {events.length > 0 && <Track view={view} live={live} />}
          <div className="relative min-h-0 flex-1">
            <div
              ref={scroller}
              tabIndex={0}
              role="region"
              aria-label="Agent steps"
              className="h-full overflow-y-auto px-5 pt-6 sm:px-7"
              onScroll={(e) => {
                const el = e.currentTarget
                follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
                if (follow.current) setBehind(false)
              }}
            >
              {intro}
              <Timeline view={view} live={live} by={approver} />
              {view.finished && <VerdictPanel finish={view.finished} decision={view.finished.decision} />}
            </div>
            {behind && (
              <button
                type="button"
                className="absolute right-5 bottom-4 min-h-11 rounded-md bg-chalk px-4 font-semibold text-night"
                onClick={() => {
                  follow.current = true
                  setBehind(false)
                  scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
                }}
              >
                Show the latest step
              </button>
            )}
          </div>
          {footer}
        </section>
      </div>
      <p className="sr-only" aria-live="polite">
        {spoken(events)}
      </p>
    </div>
  )
}

function Clock({ elapsed, running }: { elapsed: number; running: boolean }) {
  const [now, setNow] = useState(0)
  const from = useRef({ at: Date.now(), elapsed })
  useEffect(() => {
    from.current = { at: Date.now(), elapsed }
    setNow(0)
    if (!running) return
    const timer = setInterval(() => setNow(Date.now() - from.current.at), 1000)
    return () => clearInterval(timer)
  }, [elapsed, running])
  return <span className="tabular-nums text-chalk-2">{duration(elapsed + (running ? now : 0))}</span>
}

export function Investigate({ name }: { name: string }) {
  const email = useStore((s) => pick(s.plan.parsed, name))
  const plan = useStore((s) => s.plan)
  const mail = useStore((s) => pick(s.emails, name))
  const run = useStore((s) => pick(s.runs, name))
  const elsewhere = useStore((s) => s.elsewhere.includes(name))
  const [block, setBlock] = useState(false)
  const events = run?.events
  const view = useMemo(() => buildView(events ?? []), [events])

  if (!mail)
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Notice title="That email is not in this browser">
          It may have been removed by Reset demo. <a className="text-postal underline" href="#/">Back to the inbox</a>
        </Notice>
      </div>
    )
  if (!email)
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        {plan.status === 'error' ? (
          <Notice tone="problem" title="The email could not be opened">
            <p>{plan.message}</p>
            <Button className="mt-3" look="primary" onClick={() => void refreshPlan()}>
              Try again
            </Button>
          </Notice>
        ) : (
          <p role="status">Opening the email</p>
        )}
      </div>
    )

  const running = run?.status === 'running'
  const pending = view.items.findLast((i) => i.type === 'action')
  const asking = !elsewhere && (run?.status === 'waiting' || running) && pending?.type === 'action' && pending.approved === null
  // Waiting for an answer, but with nothing to answer: only a new run helps.
  const stuck = run?.status === 'waiting' && !asking && !elsewhere
  const canContinue = !!run?.token && !stuck

  return (
    <Stage
      key={name}
      email={email}
      name={name}
      events={events ?? []}
      view={view}
      live={running && !asking}
      date={new Date(run?.startedAt ?? Date.now())}
      tabNote={
        elsewhere ? 'in another tab' : asking ? 'your turn' : run?.status === 'paused' || stuck ? 'paused' : undefined
      }
      heading={
        !run
          ? 'Ready to investigate'
          : running || elsewhere
            ? 'Investigating'
            : asking
              ? 'Waiting for you'
              : run.status === 'finished'
                ? 'Finished'
                : 'Paused'
      }
      status={
        run && (
          <div className="flex items-center gap-4">
            <Clock elapsed={run.elapsed} running={running} />
            {running && !asking && !elsewhere && (
              <Button look="secondary" onClick={() => stopRun(name)}>
                Pause
              </Button>
            )}
            {run.status === 'finished' && !elsewhere && (
              <Button look="secondary" onClick={() => void restartRun(name)}>
                Investigate again
              </Button>
            )}
          </div>
        )
      }
      intro={
        !run && (
          <div className="max-w-[56ch]">
            <p className="display text-2xl leading-snug font-semibold">
              The agent checks this email, decides what it is, and asks you before it does anything.
            </p>
            <p className="mt-3 text-chalk-2">
              The email's text is sent to Google's Gemini API. A run usually takes a few minutes, and you can leave this page
              open in the meantime.
            </p>
            <label className="mt-5 flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={block}
                onChange={(e) => setBlock(e.target.checked)}
                className="size-5 accent-signal"
              />
              Also ask me to block the sender if it is phishing
            </label>
            <Button look="primary" className="mt-3 text-lg" onClick={() => void startRun(name, block)}>
              Start investigation
            </Button>
          </div>
        )
      }
      footer={
        <>
          {elsewhere && (
            <p className="border-t-2 border-signal bg-night-2 px-5 py-4 font-semibold sm:px-7">
              This email is being investigated in another tab. The steps also appear here.
            </p>
          )}
          {run?.error && !running && !elsewhere && (
            <div role="alert" className="border-t-2 border-suspicious bg-night-2 px-5 py-4 sm:px-7">
              <p className="font-semibold">{run.error.message}</p>
              {asking ? (
                <p className="text-chalk-2">Your answer was not used. You can give it again.</p>
              ) : (
                <>
                  <p className="text-chalk-2">
                    No verdict was made up.{canContinue && events?.length ? ' The steps so far are kept.' : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    {canContinue && (
                      <Button look="primary" onClick={() => void continueRun(name)}>
                        Continue from the last step
                      </Button>
                    )}
                    {(!canContinue || !run.error.retryable) && (
                      <Button look={canContinue ? 'secondary' : 'primary'} onClick={() => void restartRun(name)}>
                        {run.error.retryable ? 'Try again' : 'Start again'}
                      </Button>
                    )}
                    <Button look="secondary" onClick={() => (location.hash = '#/recorded')}>
                      Watch the recorded run
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
          {run && (run.status === 'paused' || stuck) && !run.error && !elsewhere && (
            <div className="border-t-2 border-signal bg-night-2 px-5 py-4 sm:px-7">
              <p className="font-semibold">{canContinue ? 'Paused. The steps so far are kept.' : 'Paused before a step was saved.'}</p>
              <Button
                look="primary"
                className="mt-3"
                onClick={() => void (canContinue ? continueRun(name) : restartRun(name))}
              >
                {canContinue ? 'Continue from the last step' : 'Start again'}
              </Button>
            </div>
          )}
          {asking && pending?.type === 'action' && (
            <ApprovalCard
              key={pending.key}
              name={pending.name}
              args={pending.args}
              warnings={pending.warnings}
              busy={running}
              onAnswer={(d) => void answer(name, run?.token ?? null, d)}
            />
          )}
        </>
      }
    />
  )
}
