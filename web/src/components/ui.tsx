import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { Band, Level, Severity, Verdict } from '../lib/types'

type Look = 'primary' | 'secondary' | 'night' | 'night-primary' | 'plain'

const LOOKS: Record<Look, string> = {
  primary: 'bg-postal text-white hover:bg-postal-2',
  secondary: 'border border-ink-2 bg-paper hover:bg-desk',
  night: 'border border-chalk-2 text-chalk hover:bg-night-3',
  'night-primary': 'bg-chalk text-night hover:bg-white',
  plain: 'text-postal underline underline-offset-4 hover:text-postal-2',
}

/** True when nobody is using the focus: it is nowhere, or on a heading this page moved it to. */
export function focusIsFree(): boolean {
  const at = document.activeElement
  return !at || at === document.body || at.id === 'agent-title'
}

export function Button({
  look = 'secondary',
  className = '',
  ...rest
}: { look?: Look } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`min-h-11 rounded-md px-4 py-2 font-semibold transition-colors duration-100 disabled:opacity-55 ${LOOKS[look]} ${className}`}
      {...rest}
    />
  )
}

/** Octagon, triangle, circle: the shape says it before the colour does. */
function Shape({ kind, className = '' }: { kind: 'stop' | 'warn' | 'ok' | 'none'; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`size-[1.15em] shrink-0 ${className}`} aria-hidden="true">
      {kind === 'stop' && (
        <>
          <path d="M6.3 1h7.4L19 6.3v7.4L13.7 19H6.3L1 13.7V6.3z" fill="currentColor" />
          <path d="M10 5v6.2M10 13.6v1.6" stroke="var(--hole, #fff)" strokeWidth="2.4" />
        </>
      )}
      {kind === 'warn' && (
        <>
          <path d="M10 1.2 19.4 18H.6z" fill="currentColor" />
          <path d="M10 7v5M10 13.8v1.8" stroke="var(--hole, #fff)" strokeWidth="2.2" />
        </>
      )}
      {kind === 'ok' && (
        <>
          <circle cx="10" cy="10" r="9" fill="currentColor" />
          <path d="m5.8 10.4 2.9 2.9 5.6-6" fill="none" stroke="var(--hole, #fff)" strokeWidth="2.2" />
        </>
      )}
      {kind === 'none' && (
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" />
      )}
    </svg>
  )
}

const VERDICT = {
  Phishing: { shape: 'stop', day: 'text-phishing', night: 'text-night-phishing' },
  Suspicious: { shape: 'warn', day: 'text-suspicious', night: 'text-night-suspicious' },
  Legitimate: { shape: 'ok', day: 'text-legitimate', night: 'text-night-legitimate' },
} as const

const HOLE = { '--hole': 'var(--color-night)' } as React.CSSProperties

export function VerdictMark({ verdict, night, children }: { verdict: Verdict | null; night?: boolean; children?: ReactNode }) {
  const v = verdict ? VERDICT[verdict] : null
  const color = v ? (night ? v.night : v.day) : night ? 'text-chalk-2' : 'text-ink-2'
  return (
    <span className={`inline-flex items-center gap-1.5 align-bottom font-semibold ${color}`} style={night ? HOLE : undefined}>
      <Shape kind={v?.shape ?? 'none'} />
      {children ?? verdict ?? 'No verdict'}
    </span>
  )
}

const SEVERITY: Record<Severity, Verdict> = { High: 'Phishing', Medium: 'Suspicious', Low: 'Legitimate' }

export function SeverityMark({ severity }: { severity: Severity }) {
  return <VerdictMark verdict={SEVERITY[severity]}>{severity}</VerdictMark>
}

/** The inbox order is a guess about urgency, so it is worded apart from a verdict. */
export function PriorityMark({ band }: { band: Band }) {
  const look = {
    high: ['Look first', 'text-phishing', 3],
    medium: ['Look soon', 'text-suspicious', 2],
    low: ['Can wait', 'text-ink-2', 1],
  }[band] as [string, string, number]
  return (
    <span className={`inline-flex items-center gap-2 font-semibold ${look[1]}`}>
      <svg viewBox="0 0 18 16" className="h-4 w-[18px] shrink-0" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <rect
            key={i}
            x={(i - 1) * 6.5 + 0.5}
            y={16 - i * 5}
            width="4"
            height={i * 5 - 0.5}
            fill={i <= look[2] ? 'currentColor' : 'none'}
            stroke="currentColor"
          />
        ))}
      </svg>
      {look[0]}
    </span>
  )
}

const LEVEL: Record<Level, [string, string, string]> = {
  strong: ['Strong sign', 'text-night-phishing', 'M6.3 1h7.4L19 6.3v7.4L13.7 19H6.3L1 13.7V6.3z'],
  weak: ['Weak sign', 'text-night-suspicious', 'M10 1.2 19.4 18H.6z'],
  safe: ['Nothing found', 'text-night-legitimate', 'M10 1a9 9 0 1 0 .01 0z'],
  info: ['Note', 'text-signal', 'M3 3h14v14H3z'],
}

export function LevelMark({ level, text }: { level: Level; text?: string }) {
  const [label, color, path] = LEVEL[level]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap font-semibold ${color}`}>
      <svg viewBox="0 0 20 20" className="size-3 shrink-0" aria-hidden="true">
        <path d={path} fill="currentColor" />
      </svg>
      {text ?? label}
    </span>
  )
}

export function Notice({ tone = 'info', title, children }: { tone?: 'info' | 'problem'; title: string; children?: ReactNode }) {
  return (
    <div
      role={tone === 'problem' ? 'alert' : undefined}
      className={`rounded-md border-2 bg-paper p-4 ${tone === 'problem' ? 'border-phishing' : 'border-postal'}`}
    >
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-[70ch] text-ink-2">{children}</div>}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-y border-line py-8">
      <p className="font-semibold">{title}</p>
      <div className="mt-1 max-w-[60ch] text-ink-2">{children}</div>
    </div>
  )
}
