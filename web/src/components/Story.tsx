import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useMedia } from '../lib/media'
import { LEAVING, readRoute } from '../lib/route'
import type { Scene } from '../scene/scene'

export interface Chapter {
  key: string
  content: ReactNode
}

// Trying it for real starts the browser's graphics, which can hold up the first text. If it then fails, `works` turns false.
const canDraw = () => 'WebGL2RenderingContext' in window

/**
 * The email in three dimensions, with the page's text scrolling past it. The browser does the scrolling; the scene only
 * follows. Without 3D, or when a person asks for less motion, the same text stands next to `flat`.
 */
export function Story({ chapters, flat }: { chapters: Chapter[]; flat: ReactNode }) {
  const calm = useMedia('(prefers-reduced-motion: reduce)')
  const [works, setWorks] = useState(canDraw)
  const [lit, setLit] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const view = useRef<HTMLCanvasElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const on = works && !calm

  useEffect(() => {
    const canvas = view.current
    const root = box.current
    if (!on || !canvas || !root) return
    let scene: Scene | null = null
    let gone = false
    const wide = matchMedia('(min-width: 64rem)')
    const parts = [...root.querySelectorAll<HTMLElement>('[data-chapter]')]

    let queued = 0
    const follow = () => {
      queued = 0
      const middle = innerHeight / 2
      const centers = parts.map((el) => {
        const r = el.getBoundingClientRect()
        return r.top + r.height / 2
      })
      const ends = parts.map((el) => el.firstElementChild!.getBoundingClientRect().bottom)
      const next = centers.findIndex((c) => c > middle)
      const i = next < 0 ? parts.length - 1 : Math.max(next - 1, 0)
      const span = (centers[i + 1] ?? 0) - centers[i]
      scene?.chapter(next < 1 ? (next < 0 ? parts.length - 1 : 0) : i + (middle - centers[i]) / span)
      parts.forEach((el, k) => {
        const text = el.firstElementChild as HTMLElement
        const off = (centers[k] - middle) / innerHeight
        // The first text is already there when the page opens, and the last one stays.
        // On a phone the text leaves over the page itself, so it is gone sooner there.
        // Text taller than the window leaves only once its last line has been on the screen.
        const away = off < 0 ? Math.min(-off, Math.max(0, 1 - ends[k] / innerHeight)) : off
        const fade = off < 0 && !wide.matches ? 1.5 - away * 4.4 : 1.55 - away * 3
        const held = !!text.querySelector(':focus-visible')
        const shown = held || (k === 0 && off > 0) || (k === parts.length - 1 && off < 0) ? 1 : Math.min(1, Math.max(0, fade))
        text.style.opacity = String(shown)
        // Only out of sight: a screen reader still reads it, and the Tab key still finds its links and brings them into view.
        text.style.pointerEvents = shown ? '' : 'none'
      })
    }
    const scrolled = () => (queued ||= requestAnimationFrame(follow))
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const r = canvas.getBoundingClientRect()
      scene?.hold({ x: ((e.clientX - r.x) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.y) / r.height) * 2 })
    }
    const release = () => scene?.hold(null)
    // The sheet is only a picture here, so the next screen's sheet is told where to start from.
    const leaving = () => {
      if (ghost.current) ghost.current.style.display = 'none'
      if (!['inbox', 'recorded', 'email'].includes(readRoute(location.hash).screen)) return
      const s = scene?.sheet()
      const r = canvas.getBoundingClientRect()
      if (!s || !ghost.current || r.bottom < 80) return
      Object.assign(ghost.current.style, { left: `${s.x + r.x}px`, top: `${s.y + r.y}px`, width: `${s.width}px`, height: `${s.height}px`, display: 'block' })
    }
    const lost = (e: Event) => {
      e.preventDefault()
      setWorks(false)
    }

    let near = true
    const run = () => scene?.run(near && !document.hidden)
    const watch = new IntersectionObserver(([e]) => {
      near = e.isIntersecting
      run()
    })
    const size = new ResizeObserver(() => {
      scene?.resize()
      scrolled()
    })
    // The text is on the screen first.
    const shown = new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
    // On a weak connection one request can get lost, so it is asked for twice before the flat page takes over.
    const load = () => import('../scene/scene')
    void Promise.all([load().catch(() => new Promise((r) => setTimeout(r, 1200)).then(load)), shown])
      .then(([m]) => m)
      .then((m) => (gone ? null : m.createScene(canvas, () => wide.matches, () => gone)))
      .then((s) => {
        if (!s) return
        if (gone) return s.end()
        scene = s
        size.observe(canvas)
        watch.observe(canvas)
        follow()
        run()
        setLit(true)
      })
      .catch(() => !gone && setWorks(false))

    follow()
    addEventListener('scroll', scrolled, { passive: true })
    root.addEventListener('focusin', scrolled)
    root.addEventListener('focusout', scrolled)
    root.addEventListener('pointermove', move)
    root.addEventListener('pointerleave', release)
    document.addEventListener('visibilitychange', run)
    canvas.addEventListener('webglcontextlost', lost)
    addEventListener(LEAVING, leaving)
    return () => {
      gone = true
      cancelAnimationFrame(queued)
      watch.disconnect()
      size.disconnect()
      removeEventListener('scroll', scrolled)
      root.removeEventListener('focusin', scrolled)
      root.removeEventListener('focusout', scrolled)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerleave', release)
      document.removeEventListener('visibilitychange', run)
      canvas.removeEventListener('webglcontextlost', lost)
      removeEventListener(LEAVING, leaving)
      scene?.end()
    }
  }, [on])

  if (!on) {
    const [first, ...rest] = chapters
    return (
      <div className="ruled">
        <div className="mx-auto grid w-full max-w-[84rem] items-center gap-x-[clamp(2rem,6vw,6.5rem)] gap-y-9 px-4 py-10 sm:px-8 lg:grid-cols-[1.04fr_1fr] lg:py-16">
          <div>{first.content}</div>
          {flat}
        </div>
        <div className="mx-auto grid w-full max-w-[84rem] gap-x-12 gap-y-12 px-4 pt-6 pb-16 sm:px-8 md:grid-cols-2">
          {rest.map((c) => (
            <div key={c.key}>{c.content}</div>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div ref={box} className="relative">
      <div aria-hidden="true" className="sticky top-0 h-svh overflow-hidden">
        <canvas ref={view} className={`size-full transition-opacity duration-300 ${lit ? '' : 'opacity-0'}`} />
        {/* The text always stands on the desk's own colour, even where the page runs under it. */}
        <div className="absolute inset-x-0 bottom-0 h-[62%] bg-linear-to-t from-desk from-55% to-transparent lg:hidden" />
        <div className="absolute inset-y-0 left-0 hidden w-[56%] bg-linear-to-r from-desk from-55% to-transparent lg:block" />
      </div>
      <div className="relative -mt-[100svh]">
        {chapters.map((c, i) => (
          <div
            key={c.key}
            data-chapter
            className={`mx-auto flex w-full max-w-[84rem] items-end px-4 pb-10 sm:px-8 lg:items-center lg:pb-0 ${i ? (i === chapters.length - 1 ? 'min-h-svh' : 'min-h-[150svh] max-lg:pb-[35svh]') : 'min-h-[calc(100svh-6.5rem)] md:min-h-[calc(100svh-3.75rem)]'}`}
          >
            {/* On a phone the page passes behind the text, which brings its own backing however tall it is. */}
            <div className="relative isolate w-full max-w-[36rem] before:absolute before:-inset-x-4 before:-top-14 before:-bottom-10 before:-z-1 before:bg-linear-to-t before:from-desk before:from-[calc(100%-4.5rem)] before:to-transparent sm:before:-inset-x-8 lg:w-[44%] lg:before:hidden">
              {c.content}
            </div>
          </div>
        ))}
      </div>
      <div ref={ghost} aria-hidden="true" className="pointer-events-none fixed hidden bg-[#f1eee2] [view-transition-name:sheet]" />
    </div>
  )
}
