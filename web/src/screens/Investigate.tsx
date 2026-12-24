import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { EmailPaper } from '../components/EmailPaper'
import { EvidenceIndex } from '../components/EvidenceIndex'
import { ApprovalCard, VerdictPanel } from '../components/Outcome'
import { Timeline } from '../components/Timeline'
import { Track } from '../components/Track'
import { Button, CaseTitle, focusIsFree, GoLink, Notice, PriorityMark, VerdictMark } from '../components/ui'
import { buildEvidence, two } from '../lib/evidence'
import { ACTION, duration, reasonsInWords, sentence, TOOL_LABEL } from '../lib/format'
import { useMedia } from '../lib/media'
import { fly, glide, isGliding, settledIn, still, useSame, useStable } from '../lib/motion'
import { RECORDED } from '../lib/recording'
import { caseName, lastQueue } from '../lib/route'
import { answer, continueRun, refreshPlan, restartRun, startRun, stopRun } from '../lib/run'
import { useStore } from '../lib/store'
import { buildView, collectFindings, type View } from '../lib/timeline'
import type { Band, Finding, ParsedEmail, RunEvent } from '../lib/types'

/** The one reason in the estimate that comes from memory and not from a check on the message. */
const FROM_MEMORY = 'domain previously confirmed phishing'
const NONE: Finding[] = []
const NO_REASONS: string[] = []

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

/** The box that really scrolls around an element: a pane on a large screen, the page on a phone. */
function scrollerOf(el: HTMLElement | null): HTMLElement {
  for (let at = el; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight + 1 && getComputedStyle(at).overflowY === 'auto') return at
  return document.scrollingElement as HTMLElement
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-l border-line pl-3 sm:pl-4">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="leading-snug font-semibold">{children}</dd>
    </div>
  )
}

/** What was proposed and what a person answered, from the run's own events. */
function actionFact(view: View, by: string): string {
  const actions = view.items.filter((i) => i.type === 'action')
  const open = actions.find((a) => a.approved === null)
  if (open) return `${ACTION[open.name].ask.replace('?', '')}: not decided`
  if (!actions.length) return 'None proposed'
  const yes = actions.filter((a) => a.approved).length
  const no = actions.length - yes
  return `${[yes && `${yes} approved`, no && `${no} denied`].filter(Boolean).join(', ')} by ${by}`
}

type Tab = 'message' | 'evidence'

/** What the phone's message tab says while something waits on the other tab. */
const NOTE: Record<string, string> = {
  'your turn': 'The agent needs your decision',
  paused: 'The investigation is paused',
  'in another tab': 'Being investigated in another tab',
}

interface StageProps {
  email: ParsedEmail
  name: string
  findings: Finding[]
  /** Where the findings come from, in a few words. */
  source: string
  /** Reasons in the estimate that no check on this message explains. */
  also?: string[]
  /** The inbox's estimate. A recording was made without one. */
  estimate?: { score: number; band: Band }
  /** Whether there is a run to show, even before its first step arrives. */
  started: boolean
  events: RunEvent[]
  view: View
  live: boolean
  date: Date
  kicker: string
  heading: string
  /** Says on the phone's Evidence tab what the agent needs. */
  tabNote?: string
  status: ReactNode
  /** Stands below everything, always in reach: how to start, an error, or a decision to make. */
  dock?: ReactNode
  /** Marks the first evidence from the start. */
  preselect?: boolean
  /** Who answered the approvals. A recording may have been answered by a script. */
  approver?: string
}

/** The message on one side, its evidence and the agent on the other. Used by live and recorded runs alike. */
export function Stage(props: StageProps) {
  const { email, name, source, estimate, started, events, view, live, date, kicker, heading } = props
  // A new step makes new lists. While nothing in them changed, the message and the findings are not drawn again.
  const findings = useSame(props.findings)
  const also = useSame(props.also ?? NO_REASONS)
  const { tabNote, status, dock, preselect, approver = 'a person' } = props
  const wide = useMedia('(min-width: 64rem)')
  const [tab, setTab] = useState<Tab>(started || !preselect ? 'evidence' : 'message')
  const [picked, setPicked] = useState('')
  // A run that was just started is shown where it happens.
  const [wasStarted, setWasStarted] = useState(started)
  if (started !== wasStarted) {
    setWasStarted(started)
    if (started) setTab('evidence')
  }
  const evidence = useMemo(() => buildEvidence(email, findings), [email, findings])
  const chosen =
    evidence.exhibits.find((e) => e.key === picked) ?? (preselect ? evidence.exhibits.find((e) => e.anchored) : undefined)
  const selected = chosen?.n ?? 0

  const steps = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [behind, setBehind] = useState(false)
  const mounted = useRef(false)
  const seen = useRef(events.length)

  // The stamp lands with the final decision, or once a person is asked to act on it.
  const settled = view.finished || view.items.some((i) => i.type === 'action')
  const decision = settled ? (view.finished ? view.finished.decision : view.decision) : null

  useEffect(() => {
    if (!started || (!wide && tab !== 'evidence')) return
    // On a phone, coming back to this tab is not a new step.
    const more = events.length !== seen.current
    seen.current = events.length
    if (!wide && mounted.current && !more) return
    const el = scrollerOf(steps.current)
    // Opening a run on a phone starts at the top. Only new steps move the page.
    if (el === document.scrollingElement && !mounted.current) return
    if (follow.current) glide(el, () => el.scrollHeight)
    else setBehind(true)
  }, [events, live, dock, started, wide, tab])

  useEffect(() => {
    const look = () => {
      if (!steps.current?.offsetParent) return
      const el = scrollerOf(steps.current)
      if (isGliding(el)) return
      const height = el === document.scrollingElement ? innerHeight : el.clientHeight
      follow.current = el.scrollHeight - el.scrollTop - height < 60
      if (follow.current) setBehind(false)
    }
    // Scrolling does not bubble, but it can be caught on the way down.
    addEventListener('scroll', look, { capture: true, passive: true })
    return () => removeEventListener('scroll', look, { capture: true })
  }, [])

  // The button that was used may be gone now. Focus moves on to what replaced it, never away from something in use.
  const done = !!view.finished
  useEffect(() => {
    if (mounted.current && focusIsFree())
      document.getElementById(done ? 'verdict-title' : 'agent-title')?.focus({ preventScroll: true })
    mounted.current = true
  }, [heading, done])

  /** Opens a tab and gives back its entrance, so its places can be measured before it moves. */
  function open(next: Tab): () => void {
    if (next === tab) return () => {}
    flushSync(() => setTab(next))
    if (still()) return () => {}
    // The tab that opens comes in from its own side.
    return () => void document
      .getElementById(`panel-${next}`)
      ?.firstElementChild?.animate([{ transform: `translateX(${next === 'message' ? -32 : 32}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], {
        duration: 280,
        easing: 'cubic-bezier(.16,1,.3,1)',
      })
  }
  const show = (next: Tab) => open(next)()

  const number = (n: number) => document.querySelector(`#finding-${n} > span`)

  const fromIndex = useStable((n: number) => {
    const from = number(n)?.getBoundingClientRect()
    flushSync(() => setPicked(evidence.exhibits[n - 1].key))
    const enter = wide ? null : open('message')
    const mark = document.querySelector<HTMLElement>(`[data-ns~="${n}"]`)
    const pin = document.getElementById(`pin-${n}`)
    if (mark) {
      const box = scrollerOf(mark)
      const { rect, top } = settledIn(mark, box, wide ? 'nearest' : 'center')
      const moved = top - box.scrollTop
      if (wide) glide(box, () => top)
      else box.scrollTop = top
      // The marker travels to where its twin will stand once the message has come to rest.
      const at = pin?.getBoundingClientRect()
      if (from) void fly(two(n), from, at ? new DOMRect(at.x, at.y - (wide ? moved : 0), at.width, at.height) : rect)
    }
    // On a phone the finding is on the other tab now, so its pin takes over the focus.
    if (!wide) pin?.focus({ preventScroll: true })
    enter?.()
  })

  const fromPin = useStable((n: number) => {
    const from = document.getElementById(`pin-${n}`)?.getBoundingClientRect()
    flushSync(() => setPicked(evidence.exhibits[n - 1].key))
    const row = document.getElementById(`finding-${n}`)
    const twin = number(n)
    if (!wide || !row || !twin) return
    const box = scrollerOf(row)
    const { top } = settledIn(row, box, 'nearest')
    const at = twin.getBoundingClientRect()
    const moved = top - box.scrollTop
    glide(box, () => top)
    if (from) void fly(two(n), from, new DOMRect(at.x, at.y - moved, at.width, at.height))
  })

  function backToFindings() {
    show('evidence')
    // A waiting decision comes before the findings. Its card stands at the bottom, always in reach.
    if (tabNote === 'your turn') return document.getElementById('approval-title')?.focus({ preventScroll: true })
    const button = document.getElementById(`find-${selected}`) ?? document.getElementById('tab-evidence')
    button?.scrollIntoView({ block: 'center' })
    button?.focus({ preventScroll: true })
  }

  const TABS: Tab[] = ['message', 'evidence']
  const panel = (t: Tab) =>
    wide
      ? { role: 'region', 'aria-label': t === 'message' ? 'Message' : 'Evidence and investigation' }
      : { role: 'tabpanel', id: `panel-${t}`, 'aria-labelledby': `tab-${t}` }

  return (
    <div className="flex flex-1 flex-col lg:tall:h-[calc(100dvh-3.75rem)] lg:tall:min-h-0 lg:tall:flex-none lg:tall:shrink">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-x-10 gap-y-3 border-b border-line px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <p className="kicker flex flex-wrap gap-x-4 gap-y-1">
            <a href={lastQueue()} className="relative text-lime underline underline-offset-4 after:absolute after:-inset-2.5 hover:text-lime-2">
              ← Back to inbox
            </a>
            <span className="break-all">
              {kicker} / {name}
            </span>
          </p>
          <h1 className="mt-1 text-4xl sm:text-5xl"><CaseTitle name={caseName(name)} /></h1>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-2">
          {estimate && (
            <Fact label="Triage estimate">
              <span className="flex flex-wrap items-center gap-x-3">
                <span className="font-mono">
                  {estimate.score} {estimate.score === 1 ? 'point' : 'points'}
                </span>
                <PriorityMark band={estimate.band} />
              </span>
            </Fact>
          )}
          <Fact label="Verdict">
            {decision?.verdict ? (
              <VerdictMark verdict={decision.verdict} />
            ) : view.finished ? (
              'Not reached'
            ) : started ? (
              'Not decided yet'
            ) : (
              'No verdict yet'
            )}
          </Fact>
          <Fact label="Action">{actionFact(view, approver)}</Fact>
        </dl>
      </header>

      {!wide && (
        <div
          role="tablist"
          aria-label="Case"
          className="sticky top-0 z-[5] flex gap-1 border-b border-line bg-desk-2 p-1.5"
          onKeyDown={(e) => {
            const to = { ArrowLeft: 0, ArrowRight: 1, Home: 0, End: 1 }[e.key]
            if (to === undefined) return
            e.preventDefault()
            // With two tabs, either arrow leads to the other one.
            const next = e.key.startsWith('Arrow') ? TABS[1 - TABS.indexOf(tab)] : TABS[to]
            show(next)
            document.getElementById(`tab-${next}`)?.focus()
          }}
        >
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`panel-${t}`}
              tabIndex={tab === t ? 0 : -1}
              onClick={() => show(t)}
              className={`min-h-11 flex-1 border font-semibold ${tab === t ? 'border-[#718a3f] bg-[#313d20] text-lime' : 'border-transparent text-ink-2'}`}
            >
              {t === 'message' ? 'Message' : tabNote ? `Evidence: ${tabNote}` : 'Evidence'}
            </button>
          ))}
        </div>
      )}

      <div
        className={`grid min-h-0 flex-1 ${started ? 'lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.62fr)]' : 'lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]'}`}
      >
        <div
          {...panel('message')}
          tabIndex={wide ? 0 : undefined}
          hidden={!wide && tab !== 'message'}
          className="ruled min-h-0 min-w-0 -outline-offset-4! lg:overflow-y-auto"
        >
          <div className={`p-3 sm:p-7 ${started ? 'xl:p-5' : ''}`}>
            <EmailPaper
              email={email}
              evidence={evidence}
              selected={selected}
              onPin={fromPin}
              decision={decision}
              date={date}
              live={live}
            />
          </div>
          {!wide && (
            <div className="sticky bottom-0 z-[4] flex items-center justify-between gap-3 border-t border-[#718a3f] bg-[#2c361f] px-4 py-2">
              <p role="status" className="min-w-0 leading-snug">
                {tabNote ? (
                  <strong>{NOTE[tabNote] ?? 'Investigating'}</strong>
                ) : chosen ? (
                  <>
                    <strong>
                      <span className="font-mono">{two(chosen.n)}</span> {chosen.title}
                    </strong>
                    <span className="line-clamp-2 text-sm text-ink-2">{sentence(chosen.findings[0].text)}</span>
                  </>
                ) : (
                  `${evidence.exhibits.length} findings`
                )}
              </p>
              <button type="button" onClick={backToFindings} className="min-h-11 shrink-0 text-lime underline underline-offset-4">
                {tabNote === 'your turn' ? 'Review it' : 'View findings'}
              </button>
            </div>
          )}
        </div>

        <div
          {...panel('evidence')}
          hidden={!wide && tab !== 'evidence'}
          className={`min-h-0 min-w-0 flex-col border-line bg-panel lg:border-l ${!wide && tab !== 'evidence' ? '' : 'flex'}`}
        >
          {started && (
            <>
              <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 sm:px-5">
                <h2 id="agent-title" tabIndex={-1} className="text-xl font-bold tracking-tight outline-none">
                  {heading}
                </h2>
                {status}
              </header>
              <Track view={view} live={live} />
            </>
          )}
          <div className="relative min-h-0 flex-1">
            <div
              className={`h-full lg:overflow-y-auto ${started ? 'xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] xl:overflow-hidden' : ''}`}
              tabIndex={wide ? 0 : undefined}
              role={wide ? 'region' : undefined}
              aria-label={wide ? 'Findings' : undefined}
            >
              <div className={`min-h-0 ${started ? 'xl:overflow-y-auto xl:border-r xl:border-line' : ''}`}>
                <EvidenceIndex evidence={evidence} selected={selected} onSelect={fromIndex} source={source} also={also} />
              </div>
              {started && (
                <div
                  ref={steps}
                  tabIndex={wide ? 0 : undefined}
                  role="region"
                  aria-label="Agent steps"
                  className="min-h-0 px-4 pt-6 sm:px-6 xl:overflow-y-auto"
                >
                  <Timeline view={view} live={live} by={approver} />
                  {view.finished && <VerdictPanel finish={view.finished} decision={view.finished.decision} />}
                </div>
              )}
            </div>
            {behind && (
              <button
                type="button"
                className="sticky bottom-24 left-full mr-5 mb-4 block min-h-11 border border-lime bg-desk px-4 font-semibold text-lime lg:absolute lg:right-5 lg:bottom-4 lg:left-auto lg:m-0"
                onClick={() => {
                  follow.current = true
                  setBehind(false)
                  const el = scrollerOf(steps.current)
                  glide(el, () => el.scrollHeight)
                }}
              >
                Show the latest step
              </button>
            )}
          </div>
          {(wide || started) && <div className="room:sticky bottom-0 z-[4] shrink-0 bg-panel">{dock}</div>}
        </div>
      </div>
      {/* Before a run, a phone shows how to start one under either tab, without covering what is being read. */}
      {!wide && !started && dock}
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
  return <span className="tabular-nums text-ink-2">{duration(elapsed + (running ? now : 0))}</span>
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
  const row = plan.rows.find((r) => r.name === name)
  // A run keeps the findings it began with, so a number never changes under the reader.
  const first = run?.evidence ?? pick(plan.findings, name) ?? NONE
  const estimate = run?.estimate ?? row
  const findings = useMemo(() => [...first, ...collectFindings(events ?? [])], [first, events])
  const date = useMemo(() => new Date(run?.startedAt ?? Date.now()), [run?.startedAt])

  if (!mail)
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Notice title="That email is not in this browser">
          It may have been removed by Reset demo. <a className="text-lime underline" href="#/inbox">Back to the inbox</a>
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
      kicker="Reported email"
      findings={findings}
      source="Signals from the first checks"
      also={
        // Without the findings, the reasons are all there is to show.
        reasonsInWords((estimate?.reasons ?? []).filter((r) => r === FROM_MEMORY || !findings.length))
      }
      estimate={estimate}
      started={!!run}
      preselect
      events={events ?? []}
      view={view}
      live={running && !asking}
      date={date}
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
      dock={
        <>
          {!run && !elsewhere && (
            <div className="border-t border-line bg-desk-2 px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <h2 id="agent-title" tabIndex={-1} className="text-xl font-bold tracking-tight outline-none">
                  Ready to investigate
                </h2>
                <div className="flex flex-wrap gap-2">
                  <GoLink look={name === RECORDED ? 'primary' : 'secondary'} href="#/recorded">
                    {name === RECORDED ? 'Watch its recorded run' : 'Watch a recorded run'}
                  </GoLink>
                  <Button look={name === RECORDED ? 'secondary' : 'primary'} onClick={() => void startRun(name, block)}>
                    Start investigation
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 text-[0.95rem] text-ink-2">
                Starting one needs the demo passcode. Watching the recorded run does not. A live run sends this email's text to Google's Gemini API and usually takes a few minutes. The agent asks you
                before it does anything.
              </p>
              <label className="mt-1 flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={block}
                  onChange={(e) => setBlock(e.target.checked)}
                  className="size-5 shrink-0 accent-lime"
                />
                Also ask me to block the sender if it is phishing
              </label>
            </div>
          )}
          {elsewhere && (
            <p className="border-t-2 border-lime bg-panel px-5 py-4 font-semibold sm:px-7">
              This email is being investigated in another tab. The steps also appear here.
            </p>
          )}
          {run?.error && !running && !elsewhere && (
            <div role="alert" className="border-t-2 border-suspicious bg-panel px-5 py-4 sm:px-7">
              <p className="font-semibold">{run.error.message}</p>
              {asking ? (
                <p className="text-ink-2">Your answer was not used. You can give it again.</p>
              ) : (
                <>
                  <p className="text-ink-2">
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
            <div className="border-t-2 border-lime bg-panel px-5 py-4 sm:px-7">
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
