import { useId, useState } from 'react'
import { safeLinks } from '../components/EmailPaper'
import { Button, Empty, Notice, PriorityMark, VerdictMark } from '../components/ui'
import { reasonsInWords } from '../lib/format'
import { hasRoomFor, refreshPlan } from '../lib/run'
import { addEmail, MAX_EMAIL_BYTES, MAX_EMAILS, useStore } from '../lib/store'
import type { ParsedEmail, PlanRow, Run } from '../lib/types'

function lastVerdict(run: Run | undefined) {
  const end = run?.events.at(-1)
  return end?.kind === 'finished' ? end.decision : undefined
}

function Status({ run, elsewhere }: { run: Run | undefined; elsewhere: boolean }) {
  if (elsewhere) return <span className="font-semibold text-postal">Running in another tab</span>
  if (!run) return <span className="text-ink-2">Not investigated</span>
  if (run.status === 'running') return <span className="font-semibold text-postal">Investigating now</span>
  if (run.status === 'waiting') return <span className="font-semibold text-postal">Needs your decision</span>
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
      className="enter mt-6 grid gap-4 rounded-lg border border-night-3 bg-paper p-5"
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
          className="mt-1 block w-full max-w-md rounded-md border border-ink-2 bg-desk-2 p-2 file:mr-3 file:rounded file:border-0 file:bg-night-3 file:text-ink file:px-3 file:py-1.5 file:font-semibold"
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
          className="mt-1 block w-full rounded-md border border-ink-2 bg-desk-2 p-3 font-mono text-[0.95rem]"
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

/** The email under the pointer, lit up beside the list. It turns into the full email when it is opened. */
function Preview({ row, email }: { row: Partial<PlanRow> & { name: string }; email: ParsedEmail }) {
  const reasons = reasonsInWords(row.reasons ?? [])
  return (
    <section aria-label="Preview" className="sticky top-8 hidden xl:block">
      <div className="sheet rounded-sm">
        <div className="border-b border-line px-6 py-5">
          <h2 className="line-clamp-2 text-xl font-bold break-words">{email.subject || 'No subject'}</h2>
          <p className="mt-1 truncate font-mono text-[0.95rem] text-ink-2">{email.address || 'No readable sender'}</p>
        </div>
        <p className="h-52 overflow-hidden mask-b-from-40% px-6 pt-4 break-words whitespace-pre-wrap">
          {safeLinks(email.body.slice(0, 900)) || 'This email has no readable text.'}
        </p>
      </div>
      {reasons.length > 0 && (
        <div className="mt-6">
          <h3 className="font-semibold">What the quick estimate saw</h3>
          <ul className="mt-1 list-disc pl-5 text-ink-2">
            {reasons.slice(0, 5).map((r) => (
              <li key={r}>{r}</li>
            ))}
            {reasons.length > 5 && <li>{reasons.length - 5} more</li>}
          </ul>
        </div>
      )}
    </section>
  )
}

/** The estimate's points, drawn to the scale of the riskiest email. */
function Score({ score, max }: { score: number; max: number }) {
  return (
    <span className="mt-1.5 flex items-center gap-2 text-sm text-ink-2">
      <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="h-1 w-12 shrink-0" aria-hidden="true">
        <path d="M0 2h100" stroke="var(--color-night-3)" strokeWidth="4" />
        <path d={`M0 2h${max ? (score / max) * 100 : 0}`} stroke="currentColor" strokeWidth="4" />
      </svg>
      <span className="whitespace-nowrap tabular-nums">
        {score} <span className="sr-only">risk </span>
        {score === 1 ? 'point' : 'points'}
      </span>
    </span>
  )
}

export function Inbox() {
  const plan = useStore((s) => s.plan)
  const emails = useStore((s) => s.emails)
  const runs = useStore((s) => s.runs)
  const elsewhere = useStore((s) => s.elsewhere)
  const [adding, setAdding] = useState(false)
  const [looking, setLooking] = useState('')

  const known = plan.rows.length > 0 || plan.status === 'ready'
  const sorted = new Set(plan.rows.map((r) => r.name))
  const waiting: (Partial<PlanRow> & { name: string })[] = [
    ...plan.rows,
    ...Object.keys(emails)
      .filter((name) => !sorted.has(name))
      .map((name) => ({ name })),
  ].filter((r) => emails[r.name]?.folder === 'inbox')
  const next = waiting.find((r) => runs[r.name]?.status !== 'finished') ?? waiting[0]
  // Only an email that has been read can be shown, so pointing at another keeps the layout still.
  const read = waiting.filter((r) => plan.parsed[r.name])
  const shown = read.find((r) => r.name === looking) ?? read.find((r) => r.name === next?.name) ?? read[0]
  const lit = shown && (plan.parsed[shown.name] as ParsedEmail | undefined)
  const max = Math.max(0, ...waiting.map((r) => r.score ?? 0))
  const moved = Object.values(emails).filter((m) => m.folder !== 'inbox').length

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <h1 className="text-3xl font-bold sm:text-4xl">
            {known
              ? waiting.length
                ? `${waiting.length} reported ${waiting.length === 1 ? 'email' : 'emails'} to look at`
                : 'The inbox is clear'
              : 'Reported emails'}
          </h1>
          <p className="mt-2 max-w-[60ch] text-ink-2">
            The riskiest come first. The order is a quick estimate from fixed checks, not a verdict.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:gap-3">
          <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
            Add an email
          </Button>
          {known && next && (
            <Button look="primary" onClick={() => (location.hash = `#/email/${next.name}`)}>
              {runs[next.name] ? 'Open the first one' : 'Investigate the riskiest'}
            </Button>
          )}
        </div>
      </div>

      {adding && <AddEmail onDone={() => setAdding(false)} />}

      <div className="mt-7">
        {plan.status === 'loading' && known && (
          <p role="status" className="mb-4 font-semibold">
            Sorting the inbox again
          </p>
        )}
        {plan.status === 'loading' && !known && (
          <div role="status">
            <span className="sr-only">Sorting the inbox</span>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="mb-px h-[5.5rem] bg-paper" />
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
            See what was decided in <a className="text-postal underline underline-offset-4" href="#/results">Results</a>, add
            an email of your own, or use Reset demo to start over.
          </Empty>
        )}
        {known && waiting.length > 0 && (
          <div className={`grid items-start gap-x-10 ${lit ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]' : ''} ${plan.status === 'error' ? 'mt-6' : ''}`}>
            <ol className="border-t border-line">
              {waiting.map((row) => {
                const email = plan.parsed[row.name] as ParsedEmail | undefined
                const on = row.name === shown?.name
                return (
                  <li key={row.name} className="border-b border-line">
                    <a
                      href={`#/email/${row.name}`}
                      onMouseEnter={() => setLooking(row.name)}
                      onFocus={() => setLooking(row.name)}
                      className={`group relative grid gap-x-6 gap-y-1.5 px-4 py-4 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-chalk before:transition-transform before:duration-150 sm:px-5 md:grid-cols-[8.5rem_minmax(0,1fr)_10.5rem] md:items-center ${on ? 'before:scale-y-0 xl:bg-paper xl:before:scale-y-100' : 'before:scale-y-0'} hover:bg-paper`}
                    >
                      <span className="flex items-center justify-between gap-3 md:block">
                        {row.band ? <PriorityMark band={row.band} /> : <span className="text-ink-2">Not sorted yet</span>}
                        {row.score !== undefined && <Score score={row.score} max={max} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-lg font-semibold group-hover:underline group-hover:underline-offset-4">
                          {email ? email.subject || 'No subject' : row.name}
                        </span>
                        <span className="block truncate font-mono text-[0.95rem] text-ink-2">
                          {email ? email.address || 'No readable sender' : 'Not read yet'}
                        </span>
                      </span>
                      <span className="flex items-baseline justify-between gap-3 md:block md:text-right">
                        <Status run={runs[row.name]} elsewhere={elsewhere.includes(row.name)} />
                        <span className="block text-sm text-ink-2">{row.name}</span>
                      </span>
                    </a>
                  </li>
                )
              })}
            </ol>
            {shown && lit && <Preview row={shown} email={lit} />}
          </div>
        )}
        {moved > 0 && (
          <p className="mt-4 text-ink-2">
            {moved} more {moved === 1 ? 'has' : 'have'} been moved out of the inbox. See{' '}
            <a className="text-postal underline underline-offset-4" href="#/results">
              Results
            </a>
            .
          </p>
        )}
      </div>
    </div>
  )
}
