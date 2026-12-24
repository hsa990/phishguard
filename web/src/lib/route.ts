import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { still } from './motion'
import { fetchRecording, hasRecording, readyRecording } from './recording'

export interface Route {
  screen: string
  name: string
  query: URLSearchParams
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return ''
  }
}

const SCREENS = ['inbox', 'results', 'recorded', 'how', 'email']

/** `#/` was the inbox before there was a home page. Every other address is as it was. */
export function readRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?')
  const [screen, name = ''] = path.split('/').map(decode)
  // An address nobody knows shows the inbox, as it always has.
  return { screen: !screen || SCREENS.includes(screen) ? screen : 'inbox', name, query: new URLSearchParams(query) }
}

const REPLACED = 'phishguard:replaced'
/** Sent just before the screen changes, while the old one still stands. */
export const LEAVING = 'phishguard:leaving'

/** How deep a screen lies. Going deeper moves towards the reader, and going back moves away. */
const DEPTH = ['', 'recorded', 'inbox', 'email', 'results', 'how']
export function direction(from: string, to: string): 'forward' | 'back' {
  const [a, b] = [from, to].map((h) => DEPTH.indexOf(readRoute(h).screen))
  return b < a ? 'back' : 'forward'
}

/** Notes what is being looked at in the address, without adding a step to the browser's history. */
export function replaceRoute(hash: string): void {
  if (location.hash === hash) return
  history.replaceState(history.state, '', hash)
  dispatchEvent(new Event(REPLACED))
}

/**
 * While a change is moving, the browser gives every press to the page as a whole, so the press would be lost.
 * It ends the change at once instead, and a link under it is followed. Only links: a press meant for the last
 * screen must never answer a question on this one.
 */
function pressThrough(moving: ViewTransition): void {
  const ended = new AbortController()
  const { signal } = ended
  let pressed = false
  const down = () => {
    pressed = true
    moving.skipTransition()
  }
  const click = (e: MouseEvent) => {
    ended.abort()
    if (e.target !== document.documentElement || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    document.elementFromPoint(e.clientX, e.clientY)?.closest('a')?.click()
  }
  addEventListener('pointerdown', down, { capture: true, once: true, signal })
  addEventListener('click', click, { capture: true, signal })
  const done = () => {
    // The click belonging to a press comes a little after it, when the finger or button is let go.
    if (!pressed) ended.abort()
    else setTimeout(() => ended.abort(), 700)
  }
  moving.finished.then(done, done)
}

export function useRoute(): Route {
  const [hash, setHash] = useState(location.hash)
  const shown = useRef(location.hash)
  useEffect(() => {
    let gone = false
    const change = () => {
      // The recorded run's email should be there to move to. It is nearly always here already, and never waited for long.
      if (hasRecording && !readyRecording() && readRoute(location.hash).screen === 'recorded')
        void Promise.race([fetchRecording().catch(() => {}), new Promise((r) => setTimeout(r, 600))]).then(move)
      else move()
    }
    const move = () => {
      if (gone || shown.current === location.hash) return
      const go = () => setHash(location.hash)
      const types = [direction(shown.current, location.hash)]
      shown.current = location.hash
      if (!document.startViewTransition || still()) return go()
      dispatchEvent(new Event(LEAVING))
      const update = () => flushSync(go)
      let moving: ViewTransition
      try {
        moving = document.startViewTransition({ update, types })
      } catch {
        // Browsers that know transitions but not their types take only the function.
        moving = document.startViewTransition(update)
      }
      // A second click before the first change is over skips the rest of it. That is no error.
      moving.ready.catch(() => {})
      pressThrough(moving)
    }
    const replaced = () => {
      shown.current = location.hash
      setHash(location.hash)
    }
    addEventListener('hashchange', change)
    addEventListener(REPLACED, replaced)
    return () => {
      gone = true
      removeEventListener('hashchange', change)
      removeEventListener(REPLACED, replaced)
    }
  }, [])
  return readRoute(hash)
}

export type Show = 'all' | 'first' | 'soon' | 'wait'
const SHOWS = ['all', 'first', 'soon', 'wait']

export function readQueue(query: URLSearchParams): { show: Show; at: string } {
  const show = query.get('show') ?? ''
  return { show: (SHOWS.includes(show) ? show : 'all') as Show, at: query.get('at') ?? '' }
}

export function queueHash(show: Show, at: string): string {
  const query = new URLSearchParams()
  if (show !== 'all') query.set('show', show)
  if (at) query.set('at', at)
  return `#/inbox${query.size ? `?${query}` : ''}`
}

let queue = '#/inbox'
/** Where "Back to inbox" leads: the queue as it was left. */
export const lastQueue = (): string => queue
export const rememberQueue = (hash: string): void => void (queue = hash)

export const SAMPLE = '004.eml'

export function caseName(file: string): string {
  const added = /^added-(\d+)\.eml$/.exec(file)
  return added ? `Added email ${added[1]}` : `Case ${file.replace(/\.eml$/, '')}`
}
