import { Component, type ReactNode, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, Notice } from './components/ui'
import { ApiError, onPasscodeNeeded, tryPasscode } from './lib/api'
import { refreshPlan, stopAll } from './lib/run'
import { resetDemo, useStore } from './lib/store'
import { How } from './screens/How'
import { Inbox } from './screens/Inbox'
import { Investigate } from './screens/Investigate'
import { Recorded } from './screens/Recorded'
import { Results } from './screens/Results'

const NAV = [
  ['#/', 'Inbox'],
  ['#/results', 'Results'],
  ['#/recorded', 'Recorded run'],
  ['#/how', 'How it works'],
]
const TITLES: Record<string, string> = { results: 'Results', recorded: 'Recorded run', how: 'How it works', email: 'Investigation' }

function useRoute(): string[] {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => {
      const go = () => setHash(location.hash)
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (document.startViewTransition && !still) document.startViewTransition(() => flushSync(go))
      else go()
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  return hash.replace(/^#\/?/, '').split('/').map(decodeURIComponentSafe)
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return ''
  }
}

function PasscodeDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const settle = useRef<((ok: boolean) => void) | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    onPasscodeNeeded(
      () =>
        new Promise((resolve) => {
          settle.current?.(false)
          settle.current = resolve
          setProblem('')
          if (!dialog.current?.open) dialog.current?.showModal()
        }),
    )
    return () => onPasscodeNeeded(null)
  }, [])

  const finish = (ok: boolean) => {
    settle.current?.(ok)
    settle.current = null
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="passcode-title"
      onClose={() => finish(false)}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-night-3 bg-paper p-6 text-ink"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          const code = String(new FormData(form).get('passcode') ?? '')
          setBusy(true)
          setProblem('')
          try {
            await tryPasscode(code)
            finish(true)
            form.reset()
            dialog.current?.close()
          } catch (err) {
            setProblem(err instanceof ApiError ? err.message : 'The passcode could not be checked. Try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <h2 id="passcode-title" className="display text-2xl font-bold">
          Enter the demo passcode
        </h2>
        <p className="mt-1 text-ink-2">Live runs use a shared model quota, so they need a passcode. The recorded run does not.</p>
        <label htmlFor="passcode" className="mt-5 block font-semibold">
          Passcode
        </label>
        <input
          id="passcode"
          name="passcode"
          type="password"
          autoComplete="off"
          required
          aria-invalid={!!problem}
          aria-describedby={problem ? 'passcode-problem' : undefined}
          className="mt-1 min-h-11 w-full rounded-md border border-ink-2 bg-desk-2 px-3"
        />
        {problem && (
          <p id="passcode-problem" role="alert" className="mt-2 font-semibold text-phishing">
            {problem}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button look="primary" type="submit" disabled={busy}>
            {busy ? 'Checking' : 'Continue'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}

function ResetDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const tickets = useStore((s) => s.tickets.length)
  const added = useStore((s) => Object.values(s.emails).filter((m) => m.added).length)
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="min-h-11 rounded-md px-3 text-chalk-2 hover:text-white"
      >
        Reset demo
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="reset-title"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-phishing bg-paper p-6 text-ink"
      >
        <h2 id="reset-title" className="display text-2xl font-bold">
          Reset the demo?
        </h2>
        <p className="mt-2">
          All sample emails go back to the inbox. {tickets} {tickets === 1 ? 'ticket' : 'tickets'}, {added} added{' '}
          {added === 1 ? 'email' : 'emails'}, and all drafts, blocked senders, remembered cases and the audit log are erased from
          this browser. This cannot be undone.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button autoFocus onClick={() => dialog.current?.close()}>
            Keep everything
          </Button>
          <Button
            className="border-phishing! bg-phishing! text-night"
            onClick={() => {
              stopAll()
              resetDemo()
              void refreshPlan()
              dialog.current?.close()
              location.hash = '#/'
            }}
          >
            Reset demo
          </Button>
        </div>
      </dialog>
    </>
  )
}

/** Keeps the header, and with it Reset demo, working if a screen fails. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Notice tone="problem" title="This screen could not be shown">
          <p>Your records are still saved in this browser. Reload the page, or use Reset demo if it happens again.</p>
          <Button className="mt-3" look="primary" onClick={() => location.reload()}>
            Reload the page
          </Button>
        </Notice>
      </div>
    )
  }
}

export function App() {
  const [screen, name = ''] = useRoute()
  const storageFull = useStore((s) => s.storageFull)
  const main = useRef<HTMLElement>(null)
  const first = useRef(true)

  useEffect(() => void refreshPlan(), [])
  useEffect(() => {
    document.title = screen ? `${TITLES[screen] ?? 'Inbox'} - PhishGuard` : 'PhishGuard'
    if (first.current) first.current = false
    else {
      main.current?.focus({ preventScroll: true })
      scrollTo(0, 0)
    }
  }, [screen, name])

  const here = `#/${['results', 'recorded', 'how'].includes(screen) ? screen : ''}`
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          main.current?.focus()
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-paper focus:p-3"
      >
        Skip to content
      </a>
      <header className="night relative z-10 border-b border-line bg-desk-2 text-white [view-transition-name:top]">
        <div className="flex min-h-[calc(3.75rem-1px)] flex-wrap items-center gap-x-3 px-4 sm:gap-x-6 sm:px-6">
          <a href="#/" className="display flex min-h-11 items-center gap-2.5 text-xl font-bold">
            <svg viewBox="0 0 32 24" className="h-6 w-8" aria-hidden="true">
              <path d="M4 2h24v20H4z" fill="#fff" />
              <path d="m4 2 12 9.500L28 2" fill="none" stroke="#0b1424" strokeWidth="2" />
              <path d="M0 15.500h32" stroke="#0b1424" strokeWidth="5" />
              <path d="M0 15.500h32" stroke="#8dbcff" strokeWidth="2.400" />
            </svg>
            PhishGuard
          </a>
          <nav aria-label="Main" className="order-last -mx-1 flex w-full overflow-x-auto md:order-none md:w-auto">
            {NAV.map(([href, label]) => (
              <a
                key={href}
                href={href}
                aria-current={here === href ? 'page' : undefined}
                className={`relative grid min-h-11 place-items-center px-1.5 md:min-h-[calc(3.75rem-1px)] text-sm whitespace-nowrap min-[375px]:px-2 min-[375px]:text-[0.95rem] sm:px-3 sm:text-base ${here === href ? 'font-semibold' : 'text-chalk-2 hover:text-white'}`}
              >
                {label}
                {here === href && (
                  <span aria-hidden="true" className="absolute inset-x-1.5 bottom-0 h-[3px] bg-signal [view-transition-name:nav-mark] sm:inset-x-3" />
                )}
              </a>
            ))}
          </nav>
          <div className="ml-auto">
            <ResetDialog />
          </div>
        </div>
      </header>
      {storageFull && (
        <div className="p-4">
          <Notice tone="problem" title="This browser has no room left to save">
            Your latest changes stay on screen but will be lost when you close the page. Export your tickets, then use Reset demo.
          </Notice>
        </div>
      )}
      <main ref={main} id="main" tabIndex={-1} className="flex-1 outline-none">
        <Boundary key={`${screen}/${name}`}>
          {screen === 'results' ? (
            <Results />
          ) : screen === 'how' ? (
            <How />
          ) : screen === 'recorded' ? (
            <Recorded />
          ) : screen === 'email' ? (
            <Investigate name={name} />
          ) : (
            <Inbox />
          )}
        </Boundary>
      </main>
      <PasscodeDialog />
    </div>
  )
}
