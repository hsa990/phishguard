import { Component, type ReactNode, useEffect, useRef, useState } from 'react'
import { Tags } from './components/Tags'
import { Button, GoLink, Logo, Notice } from './components/ui'
import { ApiError, onPasscodeNeeded, tryPasscode } from './lib/api'
import { fetchRecording, hasRecording } from './lib/recording'
import { useRoute } from './lib/route'
import { refreshPlan, stopAll } from './lib/run'
import { resetDemo, useStore } from './lib/store'
import { Home } from './screens/Home'
import { How } from './screens/How'
import { Inbox } from './screens/Inbox'
import { Investigate } from './screens/Investigate'
import { Recorded } from './screens/Recorded'
import { Results } from './screens/Results'

const NAV = [
  ['#/recorded', 'Recorded run'],
  ['#/inbox', 'Inbox'],
  ['#/results', 'Results'],
  ['#/how', 'How it works'],
]
const TITLES: Record<string, string> = { results: 'Results', recorded: 'Recorded run', how: 'How it works', email: 'Case' }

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
      className="m-auto w-[min(28rem,calc(100vw-2rem))] border border-edge bg-panel p-6 text-ink"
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
        <h2 id="passcode-title" className="display text-3xl">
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
          className="mt-1 min-h-11 w-full border border-edge bg-desk-2 px-3"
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
        aria-label="Reset demo"
        className="min-h-11 px-1.5 text-ink-2 hover:text-lime sm:px-3"
      >
        Reset<span className="max-sm:hidden"> demo</span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="reset-title"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] border border-phishing bg-panel p-6 text-ink"
      >
        <h2 id="reset-title" className="display text-3xl">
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
            className="border-phishing! bg-phishing! text-desk"
            onClick={() => {
              stopAll()
              resetDemo()
              void refreshPlan()
              dialog.current?.close()
              location.hash = '#/inbox'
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
  const { screen, name, query } = useRoute()
  const home = !screen
  const storageFull = useStore((s) => s.storageFull)
  const main = useRef<HTMLElement>(null)
  const first = useRef(true)

  useEffect(() => void refreshPlan(), [])
  // Fetched while nobody is waiting for it. If it fails here, the screen itself asks again.
  useEffect(() => {
    if (!hasRecording) return
    const timer = setTimeout(() => void fetchRecording().catch(() => {}), 400)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    document.title = screen ? `${TITLES[screen] ?? 'Inbox'} - PhishGuard` : 'PhishGuard'
    if (first.current) first.current = false
    else {
      main.current?.focus({ preventScroll: true })
      scrollTo(0, 0)
    }
  }, [screen, name])

  const here = home ? '' : `#/${['results', 'recorded', 'how'].includes(screen) ? screen : 'inbox'}`
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          main.current?.focus()
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-panel focus:p-3"
      >
        Skip to content
      </a>
      <header className="relative z-10 border-b border-line bg-desk-2 [view-transition-name:top]">
        <div className="flex min-h-[calc(3.75rem-1px)] flex-wrap items-center gap-x-2 px-4 min-[375px]:gap-x-3 sm:gap-x-6 sm:px-6">
          <a
            href="#/"
            aria-label="PhishGuard home"
            aria-current={home ? 'page' : undefined}
            className="flex min-h-11 items-center gap-2 text-[1.3rem] font-bold tracking-[-0.06em] min-[360px]:gap-2.5 min-[360px]:text-[1.55rem]"
          >
            <Logo className="h-7 w-[1.875rem]" />
            phishguard
          </a>
          <nav aria-label="Main" className="order-last -mx-1 flex w-full overflow-x-auto oneline:order-none oneline:w-auto">
            {NAV.map(([href, label]) => (
              <a
                key={href}
                href={href}
                aria-current={here === href ? 'page' : undefined}
                className={`relative grid min-h-11 place-items-center px-1.5 text-sm whitespace-nowrap -outline-offset-3! min-[375px]:px-2 min-[375px]:text-[0.95rem] sm:px-3 sm:text-base oneline:min-h-[calc(3.75rem-1px)] ${here === href ? 'font-semibold text-lime' : 'text-ink-2 hover:text-ink'}`}
              >
                {label}
                {here === href && (
                  <span aria-hidden="true" className="absolute inset-x-1.5 bottom-0 h-[3px] bg-lime [view-transition-name:nav-mark] sm:inset-x-3" />
                )}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-x-1 sm:gap-x-3 tags:gap-x-5">
            <Tags />
            {home ? (
              // On a phone the same button stands right below, so the tags get the room.
              <GoLink look="secondary" href="#/recorded" className="gap-2.5! px-3! max-sm:hidden">
                Watch a real run
              </GoLink>
            ) : (
              <ResetDialog />
            )}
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
      <main ref={main} id="main" tabIndex={-1} className="flex flex-1 flex-col outline-none">
        <Boundary key={`${screen}/${name}`}>
          {screen === 'results' ? (
            <Results />
          ) : screen === 'how' ? (
            <How />
          ) : screen === 'recorded' ? (
            <Recorded />
          ) : screen === 'email' ? (
            <Investigate name={name} />
          ) : home ? (
            <Home />
          ) : (
            <Inbox query={query} />
          )}
        </Boundary>
      </main>
      <PasscodeDialog />
    </div>
  )
}
