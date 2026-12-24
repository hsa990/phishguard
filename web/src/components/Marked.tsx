import { Fragment } from 'react'
import { type Evidence, type Part, segments, two } from '../lib/evidence'

interface Props {
  part: Part
  evidence: Evidence
  selected?: number
  /** Without it the text is marked but carries no pins. */
  onPin?: (n: number) => void
}

/** Digits in the first part of a domain are what that check counted, so they are set apart. */
function Digits({ text }: { text: string }) {
  const dot = text.indexOf('.')
  const name = dot < 0 ? text : text.slice(0, dot)
  return (
    <>
      {name.split(/(\d+)/).map((t, i) =>
        i % 2 ? (
          <b key={i} className="digit">
            {t}
          </b>
        ) : (
          t
        ),
      )}
      {text.slice(name.length)}
    </>
  )
}

/** A part of the message with its evidence marked. Text in, text out: nothing from the email is ever markup. */
export function Marked({ part, evidence, selected = 0, onPin }: Props) {
  const p = evidence.parts[part]
  if (!p) return null
  const of = (n: number) => evidence.exhibits[n - 1]
  const pinned = onPin ? evidence.exhibits.filter((e) => evidence.pins[e.n] === part).map((e) => e.n) : []
  return segments(p.text, p.spans, pinned).map((s, i) => {
    const levels = s.ns.map((n) => of(n).level)
    const level = levels.includes('strong') ? 'strong' : levels.includes('weak') ? 'weak' : 'info'
    const digits = part === 'from' && s.ns.some((n) => of(n).findings.some((f) => f.code === 'digits_in_domain'))
    // A link inside running text keeps the type that addresses have everywhere else.
    const link = s.ns.some((n) => of(n).findings[0].spots[0]?.[0] === 'link')
    return (
      <Fragment key={i}>
        {s.ns.length ? (
          <mark data-ns={s.ns.join(' ')} className={`spot spot-${level} ${link ? 'font-mono' : ''} ${s.ns.includes(selected) ? 'spot-on' : ''}`}>
            {digits ? <Digits text={s.text} /> : s.text}
          </mark>
        ) : (
          s.text
        )}
        {s.pins.map((n) => (
          <button
            key={n}
            type="button"
            id={`pin-${n}`}
            className="pin select-none"
            aria-pressed={n === selected}
            aria-label={`Evidence ${n}: ${of(n).title}`}
            onClick={() => onPin?.(n)}
          >
            {two(n)}
          </button>
        ))}
      </Fragment>
    )
  })
}
