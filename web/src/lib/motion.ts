import { useCallback, useLayoutEffect, useRef } from 'react'

export const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

const gliding = new WeakMap<Element, () => void>()

/** Scrolls like something with weight. A new target takes over from where it is, and the reader's own scroll always wins. */
export function glide(box: HTMLElement, target: () => number): void {
  if (still()) {
    box.scrollTop = target()
    return
  }
  gliding.get(box)?.()
  let at = box.scrollTop
  let speed = 0
  let last = 0
  let frame = 0
  const from = box === document.scrollingElement ? window : box
  const stop = () => {
    cancelAnimationFrame(frame)
    gliding.delete(box)
    removeEventListener('hashchange', stop)
    for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) from.removeEventListener(e, stop)
  }
  const step = (now: number) => {
    const dt = Math.min((now - (last || now - 16)) / 1000, 0.032)
    last = now
    const to = Math.max(0, Math.min(target(), box.scrollHeight - box.clientHeight))
    // A spring that settles without passing its target.
    speed += ((to - at) * 90 - speed * 19) * dt
    at += speed * dt
    box.scrollTop = at
    if (Math.abs(to - at) < 0.5 && Math.abs(speed) < 8) {
      box.scrollTop = to
      stop()
    } else frame = requestAnimationFrame(step)
  }
  for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) from.addEventListener(e, stop, { passive: true, once: true })
  // The next screen starts at its own top.
  addEventListener('hashchange', stop)
  gliding.set(box, stop)
  frame = requestAnimationFrame(step)
}

export const isGliding = (box: Element): boolean => gliding.has(box)

/** Where an element would stand once its box has scrolled it into view, without showing the jump. */
export function settledIn(el: Element, box: HTMLElement, block: ScrollLogicalPosition): { rect: DOMRect; top: number } {
  const before = box.scrollTop
  el.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' })
  const rect = el.getBoundingClientRect()
  const top = box.scrollTop
  box.scrollTop = before
  return { rect, top }
}

/** Carries a numbered marker from its finding to the words it stands for, in an arc towards the reader. */
export function fly(label: string, from: DOMRect, to: DOMRect): Promise<unknown> {
  if (still() || !from.width || !to.width) return Promise.resolve()
  const el = document.createElement('span')
  el.className = 'flyer'
  el.textContent = label
  el.setAttribute('aria-hidden', 'true')
  document.body.append(el)
  const [x0, y0] = [from.x + from.width / 2, from.y + from.height / 2]
  const [x1, y1] = [to.x + to.width / 2, to.y + to.height / 2]
  const far = Math.hypot(x1 - x0, y1 - y0)
  const at = (t: number) => {
    const rise = Math.sin(t * Math.PI)
    return `translate(${x0 + (x1 - x0) * t}px, ${y0 + (y1 - y0) * t - rise * Math.min(far * 0.16, 90)}px) translate(-50%, -50%) perspective(500px) rotateY(${(1 - t) * -50 * Math.sign(x1 - x0 || 1)}deg) scale(${1 + rise * 0.7 - t * 0.12})`
  }
  const frames = Array.from({ length: 13 }, (_, i) => ({ transform: at(i / 12), opacity: i === 12 ? 0 : 1 }))
  const go = el.animate(frames, { duration: Math.min(300 + far * 0.18, 520), easing: 'cubic-bezier(.45,0,.2,1)' })
  return go.finished.catch(() => {}).then(() => el.remove())
}

/** The same function for the life of a component, so parts that did not change are not drawn again. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: A) => latest.current(...args), [])
}

/** Keeps the earlier list while its members are the same. */
export function useSame<T>(list: T[]): T[] {
  const kept = useRef(list)
  if (kept.current.length !== list.length || list.some((v, i) => v !== kept.current[i])) kept.current = list
  return kept.current
}
