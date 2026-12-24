import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import type { Band, Level, Severity, Verdict } from '../lib/types'

type Look = 'primary' | 'secondary' | 'plain'

const LOOKS: Record<Look, string> = {
  primary: 'border border-lime bg-lime text-lime-ink hover:bg-lime-2',
  secondary: 'border border-edge hover:border-lime hover:bg-chosen',
  plain: 'text-lime underline underline-offset-4 hover:text-lime-2',
}

/** The envelope-shield. The same shapes as the supplied logo file. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="48 62 416 389" className={className} aria-hidden="true">
      <path
        fill="#d5f560"
        fillRule="evenodd"
        d="M48 62h416v221L256 451 48 283zM100 127v52l156 129 156-129v-52L256 230zM256 139l39 39-39 39-39-39z"
      />
    </svg>
  )
}

/** Case and file numbers in the type that sets a zero apart from the letter o. */
export function CaseTitle({ name }: { name: string }) {
  return name.split(/(\d+)/).map((t, i) =>
    i % 2 ? (
      <span key={i} className="font-mono text-[0.84em] tracking-tight">
        {t}
      </span>
    ) : (
      t
    ),
  )
}

const LINK: Record<'primary' | 'secondary', string> = {
  primary: `${LOOKS.primary} justify-between`,
  secondary: LOOKS.secondary,
}

/** A link that looks like a button, because it goes somewhere. */
export function GoLink({
  look = 'primary',
  className = '',
  children,
  ...rest
}: { look?: 'primary' | 'secondary' } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      className={`inline-flex min-h-11 items-center gap-5 px-4 py-2 font-bold whitespace-nowrap transition-colors duration-100 ${LINK[look]} ${className}`}
      {...rest}
    >
      {children}
      <span aria-hidden="true">↗</span>
    </a>
  )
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
      className={`min-h-11 px-4 py-2 font-semibold transition-colors duration-100 disabled:opacity-55 ${LOOKS[look]} ${className}`}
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
  Phishing: { shape: 'stop', color: 'text-phishing' },
  Suspicious: { shape: 'warn', color: 'text-suspicious' },
  Legitimate: { shape: 'ok', color: 'text-legitimate' },
} as const

export function VerdictMark({ verdict, children }: { verdict: Verdict | null; children?: ReactNode }) {
  const v = verdict ? VERDICT[verdict] : null
  return (
    <span className={`inline-flex items-center gap-1.5 align-bottom font-semibold ${v?.color ?? 'text-ink-2'}`}>
      <Shape kind={v?.shape ?? 'none'} />
      {children ?? verdict ?? 'No verdict'}
    </span>
  )
}

const SEVERITY: Record<Severity, Verdict> = { High: 'Phishing', Medium: 'Suspicious', Low: 'Legitimate' }

export function SeverityMark({ severity }: { severity: Severity }) {
  return <VerdictMark verdict={SEVERITY[severity]}>{severity}</VerdictMark>
}

export const BAND: Record<Band, string> = { high: 'Look first', medium: 'Look soon', low: 'Can wait' }

/** The inbox order is a guess about urgency, so it is worded and drawn apart from a verdict. */
export function PriorityMark({ band }: { band: Band }) {
  const color = { high: 'text-phishing', medium: 'text-suspicious', low: 'text-ink-2' }[band]
  const filled = { high: 3, medium: 2, low: 1 }[band]
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap ${color}`}>
      <svg viewBox="0 0 26 10" className="h-2.5 w-[26px] shrink-0" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <path key={i} d={`M${i * 8 + 5} 1l4 4-4 4-4-4z`} fill={i < filled ? 'currentColor' : 'none'} stroke="currentColor" />
        ))}
      </svg>
      {BAND[band]}
    </span>
  )
}

const LEVEL: Record<Level, [string, string, string]> = {
  strong: ['Strong sign', 'text-phishing', 'M6.3 1h7.4L19 6.3v7.4L13.7 19H6.3L1 13.7V6.3z'],
  weak: ['Weak sign', 'text-suspicious', 'M10 1.2 19.4 18H.6z'],
  safe: ['Nothing found', 'text-ink-2', 'M10 1a9 9 0 1 0 .01 0z'],
  info: ['Note', 'text-ink-2', 'M3 3h14v14H3z'],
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
      className={`border bg-panel p-4 ${tone === 'problem' ? 'border-phishing' : 'border-edge'}`}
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
