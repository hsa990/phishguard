import { memo } from 'react'
import type { Evidence } from '../lib/evidence'
import { two } from '../lib/evidence'
import { sentence } from '../lib/format'
import { LevelMark } from './ui'

interface Props {
  evidence: Evidence
  selected: number
  onSelect: (n: number) => void
  /** Where these findings come from. */
  source: string
  /** Reasons in the estimate that no check on this message explains. */
  also: string[]
}

/** The numbered findings. A number here is the same number in the message. */
export const EvidenceIndex = memo(function EvidenceIndex({ evidence, selected, onSelect, source, also }: Props) {
  const { exhibits, clear } = evidence
  return (
    <section aria-labelledby="evidence-title">
      <header className="flex items-end justify-between gap-4 border-b border-line px-4 py-3 sm:px-5">
        <div>
          <h2 id="evidence-title" className="text-xl font-bold tracking-tight">
            Evidence index
          </h2>
          <p className="text-sm text-ink-2">{source}</p>
        </div>
        <p className="kicker whitespace-nowrap">
          {two(exhibits.length)} {exhibits.length === 1 ? 'item' : 'items'}
        </p>
      </header>
      {exhibits.length === 0 && (
        <p className="border-b border-line px-4 py-4 sm:px-5">
          {clear.length ? 'The checks found no signs. That is not proof that the email is safe.' : 'No findings yet.'}
        </p>
      )}
      <ol>
        {exhibits.map((e) => {
          const on = e.n === selected
          return (
            <li
              key={e.key}
              id={`finding-${e.n}`}
              className={`relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 border-b border-line px-4 py-3 sm:px-5 ${e.anchored ? 'hover:bg-[#272f22]' : ''} ${on ? 'bg-chosen shadow-[inset_3px_0_var(--color-lime)]' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`grid size-8 place-items-center border font-mono text-sm ${on ? 'border-lime bg-lime font-bold text-lime-ink' : e.anchored ? 'border-edge' : 'border-dashed border-edge text-ink-2'}`}
              >
                {two(e.n)}
              </span>
              <div className="min-w-0">
                <h3 className="leading-snug font-bold">
                  {e.anchored ? (
                    <button
                      type="button"
                      id={`find-${e.n}`}
                      aria-pressed={on}
                      onClick={() => onSelect(e.n)}
                      className="text-left wrap-anywhere after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-3 focus-visible:after:outline-lime"
                    >
                      <span className="sr-only">Evidence {e.n}: </span>
                      {e.title}
                    </button>
                  ) : (
                    <>
                      <span className="sr-only">Evidence {e.n}: </span>
                      {e.title}
                    </>
                  )}
                </h3>
                {e.findings.map((f) => (
                  <p key={f.code + f.text} className="mt-1 text-[0.95rem] leading-snug break-words text-ink-2">
                    {sentence(f.text)}
                  </p>
                ))}
                {!e.anchored && (
                  <p className="mt-1.5 border-l-2 border-edge pl-2.5 text-[0.95rem] leading-snug">
                    <strong>Not marked in the message.</strong> {e.why}
                  </p>
                )}
                <p className="mt-1.5 text-sm">
                  <LevelMark level={e.level} />
                </p>
              </div>
            </li>
          )
        })}
      </ol>
      {also.length > 0 && (
        <div className="border-b border-line px-4 py-3 text-[0.95rem] sm:px-5">
          <h3 className="font-bold">Also counted in the estimate</h3>
          {also.map((r) => (
            <p key={r} className="mt-1 text-ink-2">
              {r}. No text in this message is marked for it.
            </p>
          ))}
        </div>
      )}
      {clear.length > 0 && exhibits.length > 0 && (
        <div className="border-b border-line px-4 py-3 text-[0.95rem] sm:px-5">
          <h3 className="font-bold">Checks that found nothing</h3>
          {clear.map((f) => (
            <p key={f.code} className="mt-1 leading-snug text-ink-2">
              {f.text}
            </p>
          ))}
          <p className="mt-2">Finding nothing is not proof that an email is safe.</p>
        </div>
      )}
      {clear.length > 0 && exhibits.length === 0 && (
        <ul className="grid gap-1.5 px-4 py-3 text-[0.95rem] text-ink-2 sm:px-5">
          {clear.map((f) => (
            <li key={f.code}>{f.text}</li>
          ))}
        </ul>
      )}
    </section>
  )
})
