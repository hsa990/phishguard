import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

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

/** Notes what is being looked at in the address, without adding a step to the browser's history. */
export function replaceRoute(hash: string): void {
  if (location.hash === hash) return
  history.replaceState(history.state, '', hash)
  dispatchEvent(new Event(REPLACED))
}

export function useRoute(): Route {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => {
      const go = () => setHash(location.hash)
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (document.startViewTransition && !still) document.startViewTransition(() => flushSync(go))
      else go()
    }
    const replaced = () => setHash(location.hash)
    addEventListener('hashchange', change)
    addEventListener(REPLACED, replaced)
    return () => {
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
