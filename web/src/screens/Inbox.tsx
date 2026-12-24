import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Marked } from '../components/Marked'
import { BAND, Button, Empty, GoLink, Notice, PriorityMark, VerdictMark } from '../components/ui'
import { buildEvidence, plain, two } from '../lib/evidence'
import { reasonsInWords } from '../lib/format'
import { useMedia } from '../lib/media'
import { still } from '../lib/motion'
import { RECORDED } from '../lib/recording'
import { queueHash, readQueue, rememberQueue, replaceRoute, type Show } from '../lib/route'
import { hasRoomFor, refreshPlan } from '../lib/run'
import { addEmail, MAX_EMAIL_BYTES, MAX_EMAILS, useStore } from '../lib/store'
import type { Band, Finding, ParsedEmail, PlanRow, Run } from '../lib/types'

const COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-x-3 px-3 sm:grid-cols-[7.6rem_minmax(0,1fr)_9.5rem_3.2rem] sm:px-4'

function lastVerdict(run: Run | undefined) {
  const end = run?.events.at(-1)
  return end?.kind === 'finished' ? end.decision : undefined
}

function Status({ run, elsewhere }: { run: Run | undefined; elsewhere: boolean }) {
  if (elsewhere) return <span className="font-semibold text-lime">Running in another tab</span>
  if (!run) return <span className="text-ink-2">No verdict yet</span>
  if (run.status === 'running') return <span className="font-semibold text-lime">Investigating now</span>
  if (run.status === 'waiting') return <span className="font-semibold text-lime">Needs your decision</span>
  if (run.status === 'paused') return <span className="font-semibold">Paused</span>
  const decision = lastVerdict(run)
  return <VerdictMark verdict={decision?.verdict ?? null}>{decision?.verdict ?? 'No verdict reached'}</VerdictMark>
}

function AddEmail({ onDone }: { onDone: () => void }) {
  const emails = useStore((s) => s.emails)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState('')
  const id = useId()

  function add(raw: string) {
    const size = new Blob([raw]).size
    if (!raw.trim()) return setProblem('The email is empty. Paste the full text, including the From and Subject lines.')
    if (size > MAX_EMAIL_BYTES) return setProblem('That email is larger than 256 KB. Try one without attachments.')
    if (Object.keys(emails).length >= MAX_EMAILS || !hasRoomFor(raw))
      return setProblem('The inbox is full. Use Reset demo to make room.')
    if (!/^(from|subject|to|received|return-path|date|mime-version)\s*:/im.test(raw.slice(0, 20_000)))
      return setProblem('This does not look like an email. It should start with lines such as From: and Subject:')
    const name = addEmail(raw)
    void refreshPlan()
    onDone()
    location.hash = `#/email/${name}`
  }

  return (
    <form
      className="enter mt-6 grid gap-4 border border-edge bg-panel p-5"
      onSubmit={(e) => {
        e.preventDefault()
        add(text)
      }}
    >
      <p id={`${id}-privacy`} className="max-w-[70ch] font-semibold">
        Do not add private emails. When you investigate an email, its text is sent to Google's Gemini API, which may use it to
        improve Google's products.
      </p>
      <div>
        <label htmlFor={`${id}-file`} className="font-semibold">
          Choose an .eml file
        </label>
        <input
          id={`${id}-file`}
          type="file"
          accept=".eml,message/rfc822,text/plain"
          aria-describedby={`${id}-privacy`}
          className="mt-1 block w-full max-w-md border border-edge bg-desk-2 p-2 file:mr-3 file:border-0 file:bg-chosen file:text-ink file:px-3 file:py-1.5 file:font-semibold"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            if (file.size > MAX_EMAIL_BYTES) setProblem('That file is larger than 256 KB. Try an email without attachments.')
            else add(await file.text())
            e.target.value = ''
          }}
        />
      </div>
      <div>
        <label htmlFor={`${id}-text`} className="font-semibold">
          Or paste the raw email
        </label>
        <textarea
          id={`${id}-text`}
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'From: Name <name@example.com>\nTo: you@example.com\nSubject: ...\n\nThe message'}
          aria-describedby={problem ? `${id}-problem` : `${id}-privacy`}
          aria-invalid={!!problem}
          spellCheck={false}
          className="mt-1 block w-full border border-edge bg-desk-2 p-3 font-mono text-[0.95rem]"
        />
      </div>
      {problem && (
        <p id={`${id}-problem`} role="alert" className="font-semibold text-phishing">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={onDone}>Cancel</Button>
        <Button look="primary" type="submit">
          Add to inbox
        </Button>
      </div>
    </form>
  )
}

type Row = Partial<PlanRow> & { name: string }

const SHOW: [Show, string, Band | null][] = [
  ['all', 'All', null],
  ['first', BAND.high, 'high'],
  ['soon', BAND.medium, 'medium'],
  ['wait', BAND.low, 'low'],
]

const NONE: Finding[] = []

/** The selected report on paper: what it is, why it was flagged, and the way in. */
function Preview({ row, email, run, elsewhere }: { row: Row; email: ParsedEmail; run: Run | undefined; elsewhere: boolean }) {
  const findings = useStore((s) => s.plan.findings[row.name]) ?? NONE
  const evidence = useMemo(() => buildEvidence(email, findings), [email, findings])
  const { exhibits } = evidence
  const reasons = exhibits.length ? [] : reasonsInWords(row.reasons ?? [])
  return (
    <section aria-labelledby="preview-subject" className="min-w-0 lg:sticky lg:top-6">
      <div className="sheet">
        <p className="kicker flex justify-between gap-4 border-b border-line bg-panel px-4 py-2 sm:px-5">
          <span>Selected report</span>
          <span className="break-all">{row.name}</span>
        </p>
        <div className="px-4 pt-4 pb-5 sm:px-5">
          <h2 id="preview-subject" tabIndex={-1} className="display line-clamp-4 text-[1.75rem] break-words outline-none sm:text-4xl">
            {plain(email.subject) || 'No subject'}
          </h2>
          <p className="mt-3 border-b border-line pb-3 font-mono text-[0.95rem] wrap-anywhere">
            <span className="text-ink-2">From </span>
            {email.address ? <Marked part="from" evidence={evidence} /> : 'No readable sender'}
          </p>
          <h3 className="mt-3 font-bold">{exhibits.length || reasons.length ? 'Why it was flagged' : 'Nothing was flagged'}</h3>
          {exhibits.length > 0 ? (
            <>
              <ol className="mt-2 grid gap-1.5">
                {exhibits.slice(0, 5).map((e) => (
                  <li key={e.key} className="flex items-baseline gap-2.5">
                    <span className="border border-[#929f67] bg-[#dfe8b8] px-1.5 font-mono text-sm text-[#3a471a]">{two(e.n)}</span>
                    {e.title}
                  </li>
                ))}
              </ol>
              {exhibits.length > 5 && <p className="mt-2 text-ink-2">{exhibits.length - 5} more in the case</p>}
            </>
          ) : reasons.length > 0 ? (
            <ul className="mt-2 list-disc pl-5">
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 max-w-[44ch]">
              The fixed checks found no signs. That is not proof that the email is safe, so it still needs a look.
            </p>
          )}
        </div>
      </div>
      <div className="relative flex flex-wrap items-center justify-between gap-3 border border-line bg-[#20281b] px-4 py-3 shadow-[5px_5px_#151913,6px_6px_#575d50] sm:px-5">
        <p>
          <Status run={run} elsewhere={elsewhere} />
        </p>
        <div className="flex flex-wrap gap-2">
          {row.name === RECORDED && <GoLink href="#/recorded">Watch its recorded run</GoLink>}
          <GoLink look={row.name === RECORDED ? 'secondary' : 'primary'} href={`#/email/${row.name}`}>
            {run ? 'Open case' : 'Open investigation'}
          </GoLink>
        </div>
      </div>
    </section>
  )
}

/** Stands the marker behind the selected row. */
function placeMarker(marker: HTMLElement | null): void {
  const at = marker?.parentElement?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (!marker || !at) return
  marker.style.transform = `translateY(${at.offsetTop}px)`
  marker.style.height = `${at.offsetHeight}px`
}

/** The rows change height when the window is turned or resized, without anything being drawn again. */
function watchMarker(kept: { current: HTMLLIElement | null }, el: HTMLLIElement | null) {
  kept.current = el
  if (!el?.parentElement) return
  const watch = new ResizeObserver(() => placeMarker(el))
  watch.observe(el.parentElement)
  return () => {
    kept.current = null
    watch.disconnect()
  }
}

export function Inbox({ query }: { query: URLSearchParams }) {
  const plan = useStore((s) => s.plan)
  const emails = useStore((s) => s.emails)
  const runs = useStore((s) => s.runs)
  const elsewhere = useStore((s) => s.elsewhere)
  const [adding, setAdding] = useState(false)
  const wide = useMedia('(min-width: 64rem)')
  const { show, at } = readQueue(query)
  useEffect(() => rememberQueue(queueHash(show, at)), [show, at])

  const known = plan.rows.length > 0 || plan.status === 'ready'
  const sorted = new Set(plan.rows.map((r) => r.name))
  const waiting: Row[] = [
    ...plan.rows,
    ...Object.keys(emails)
      .filter((name) => !sorted.has(name))
      .map((name) => ({ name })),
  ].filter((r) => emails[r.name]?.folder === 'inbox')
  const next = waiting.find((r) => runs[r.name]?.status !== 'finished') ?? waiting[0]
  const moved = Object.values(emails).filter((m) => m.folder !== 'inbox').length

  const inGroup = (band: Band | null) => (band ? waiting.filter((r) => r.band === band) : waiting)
  const rows = inGroup(SHOW.find(([key]) => key === show)![2])
  // The selection always stands in the list being shown. When a filter hides it, the first row takes over.
  const chosen = rows.find((r) => r.name === at) ?? rows.find((r) => r.name === next?.name) ?? rows[0]
  const email = chosen && (plan.parsed[chosen.name] as ParsedEmail | undefined)

  // One marker slides between the rows, so the eye can follow what is selected.
  const marker = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => placeMarker(marker.current))

  function select(name: string) {
    const same = name === chosen?.name
    const down = rows.findIndex((r) => r.name === name) > rows.findIndex((r) => r.name === chosen?.name)
    if (!same) flushSync(() => replaceRoute(queueHash(show, name)))
    if (!same && !still())
      document.querySelector('[aria-labelledby="preview-subject"]')?.animate(
        [{ transform: `perspective(1400px) translateY(${down ? 26 : -26}px) rotateX(${down ? -14 : 14}deg)`, opacity: 0.2 }, { transform: 'perspective(1400px)', opacity: 1 }],
        { duration: 320, easing: 'cubic-bezier(.16,1,.3,1)' },
      )
    // Below the large layout the report stands above the list, so the reader is taken to it.
    if (wide) return
    const title = document.getElementById('preview-subject')
    title?.focus({ preventScroll: true })
    title?.closest('section')?.scrollIntoView({ block: 'start' })
  }

  // On small screens the report comes first, for the eye and for the keyboard alike.
  const list = (
    <div className="min-w-0 border border-line bg-panel">
                <div role="group" aria-label="Show by priority" className="flex flex-wrap gap-0.5 border-b border-line p-1.5 sm:gap-1 sm:p-2">
                  {SHOW.map(([key, label, band]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={show === key}
                      onClick={() => replaceRoute(queueHash(key, at))}
                      className={`min-h-11 border px-1.5 text-sm whitespace-nowrap sm:px-3 sm:text-[0.95rem] ${show === key ? 'border-[#718a3f] bg-[#313d20] text-lime' : 'border-transparent text-ink-2 hover:border-line'}`}
                    >
                      {label} <span className="font-mono text-sm">{inGroup(band).length}</span>
                    </button>
                  ))}
                </div>
                <div aria-hidden="true" className={`${COLUMNS} kicker border-b border-line py-2`}>
                  <span className="hidden sm:block">Priority</span>
                  <span>Subject / sender</span>
                  <span className="hidden sm:block">Status</span>
                  <span className="text-right">Points</span>
                </div>
                {rows.length === 0 ? (
                  <p className="px-4 py-6">No emails in this group.</p>
                ) : (
                  <ol key={show} className="enter relative isolate">
                    <li ref={(el) => watchMarker(marker, el)} aria-hidden="true" className="absolute inset-x-0 top-0 -z-1 bg-chosen shadow-[inset_3px_0_var(--color-lime)] transition-transform duration-300 ease-out" />
                    {rows.map((row) => {
                      const mail = plan.parsed[row.name] as ParsedEmail | undefined
                      const on = row.name === chosen?.name
                      const status =
                        row.name === RECORDED && !runs[row.name] ? (
                          <span className="font-semibold text-lime">Recorded run</span>
                        ) : (
                          <Status run={runs[row.name]} elsewhere={elsewhere.includes(row.name)} />
                        )
                      return (
                        <li key={row.name} className="border-b border-[#343e32] last:border-0">
                          <button
                            type="button"
                            aria-pressed={on}
                            onClick={() => select(row.name)}
                            onDoubleClick={() => (location.hash = `#/email/${row.name}`)}
                            className={`${COLUMNS} w-full py-2.5 text-left -outline-offset-4! ${on ? 'forced-colors:bg-[Highlight]' : 'hover:bg-[#272f22]'}`}
                          >
                            <span className="col-span-full mb-0.5 text-sm sm:col-auto sm:mb-0 sm:text-[0.95rem]">
                              {row.band ? <PriorityMark band={row.band} /> : <span className="text-ink-2">Not sorted yet</span>}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate font-bold">{mail ? plain(mail.subject) || 'No subject' : row.name}</span>
                              <span className="block truncate font-mono text-sm text-ink-2">
                                {mail ? mail.address || 'No readable sender' : 'Not read yet'}
                              </span>
                              {(runs[row.name] || elsewhere.includes(row.name) || row.name === RECORDED) && (
                                <span className="mt-0.5 block text-sm sm:hidden">{status}</span>
                              )}
                            </span>
                            <span className="hidden text-[0.95rem] sm:block">{status}</span>
                            <span className="text-right font-mono whitespace-nowrap">
                              {row.score ?? '-'}
                              <span className="sr-only"> triage points</span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </div>
  )

  return (
    <div className="ruled flex-1">
      <div className="mx-auto w-full max-w-[84rem] px-4 py-7 sm:px-8 sm:py-9">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div>
            <p className="kicker">
              Inbox{known && ` / ${waiting.length} reported ${waiting.length === 1 ? 'message' : 'messages'}`}
            </p>
            <h1 className="mt-1 text-[clamp(3rem,7vw,5.5rem)] leading-[0.92]!">
              {known && !waiting.length ? 'The inbox is clear' : 'Reported emails'}
            </h1>
            <p className="mt-3 max-w-[38rem] text-ink-2">
              Every email and its evidence is open to look through. Only starting a live investigation needs a passcode, and the
              recorded run shows a whole one without it.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 sm:gap-3">
            <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
              Add an email
            </Button>
            {known && next && (
              <GoLink look="secondary" href={`#/email/${next.name}`}>
                {runs[next.name] ? 'Open the first one' : 'Open the riskiest'}
              </GoLink>
            )}
            <GoLink href="#/recorded">Watch the recorded run</GoLink>
          </div>
        </div>

        {adding && <AddEmail onDone={() => setAdding(false)} />}

        <div className="mt-6">
          {plan.status === 'loading' && known && (
            <p role="status" className="mb-4 font-semibold">
              Sorting the inbox again
            </p>
          )}
          {plan.status === 'loading' && !known && (
            <div role="status" className="border border-line bg-panel">
              <p className="border-b border-line px-4 py-3 text-ink-2">Sorting the inbox</p>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 border-b border-line last:border-0" />
              ))}
            </div>
          )}
          {plan.status === 'error' && (
            <Notice tone="problem" title={known ? 'The order below may be out of date' : 'The inbox could not be sorted'}>
              <p>{plan.message}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Button look="primary" onClick={() => void refreshPlan()}>
                  Try again
                </Button>
                <Button onClick={() => (location.hash = '#/recorded')}>Watch the recorded run</Button>
              </div>
            </Notice>
          )}
          {plan.status === 'ready' && waiting.length === 0 && (
            <Empty title="Every email has been handled">
              See what was decided in <a className="text-lime underline underline-offset-4" href="#/results">Results</a>, add an
              email of your own, or use Reset demo to start over.
            </Empty>
          )}
          {known && waiting.length > 0 && (
            <div
              className={`grid items-start gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] ${plan.status === 'error' ? 'mt-6' : ''}`}
            >
              {wide && list}
              {chosen && email ? (
                <Preview key={chosen.name} row={chosen} email={email} run={runs[chosen.name]} elsewhere={elsewhere.includes(chosen.name)} />
              ) : (
                chosen && <p className="border border-line bg-panel p-4">This email has not been read yet.</p>
              )}
              {!wide && list}
            </div>
          )}
          {known && waiting.length > 0 && (
            <p className="mt-4 max-w-[70ch] text-ink-2">
              A low score means the checks found little. It never means an email is safe.
            </p>
          )}
          {moved > 0 && (
            <p className="mt-2 text-ink-2">
              {moved} more {moved === 1 ? 'has' : 'have'} been moved out of the inbox. See{' '}
              <a className="text-lime underline underline-offset-4" href="#/results">
                Results
              </a>
              .
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
