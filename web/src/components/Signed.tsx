import { useEffect, useRef } from 'react'
import { useMedia } from '../lib/media'

const HEART = 'M12 21C5.6 15.9 2 12.4 2 8.2 2 5.200 4.300 3 7.100 3 9.100 3 10.900 4.100 12 5.900 13.100 4.100 14.900 3 16.900 3 19.700 3 22 5.200 22 8.200 22 12.400 18.400 15.900 12 21z'

/** The line as a forger would write it. Every digit stands in for a letter. */
const FAKE = 'l0ve H1sham A1bait1'
const REAL = 'love Hisham Albaiti'

function Tile({ fake, real }: { fake: string; real: string }) {
  return (
    <span data-tile className="relative inline-block text-lime-ink">
      <span className="absolute inset-0 -mx-px bg-lime" />
      <span data-fake className="relative inline-block">
        {fake}
      </span>
      <span data-real className="absolute inset-0 opacity-0">
        {real}
      </span>
    </span>
  )
}

const letters = (from: number, to: number, plain: boolean) =>
  [...REAL.slice(from, to)].map((real, i) => (plain || FAKE[from + i] === real ? <span key={i}>{real}</span> : <Tile key={i} fake={FAKE[from + i]} real={real} />))

/**
 * "Made with love by Hisham Albaiti", spelled with lookalike digits like the sender in the sample email. Each one is
 * caught, turned over and corrected, and the word that is left becomes a heart. Pointing at the line plays it again.
 */
export function Signed() {
  const line = useRef<HTMLButtonElement>(null)
  const play = useRef<() => void>(() => {})
  const calm = useMedia('(prefers-reduced-motion: reduce)')

  useEffect(() => {
    const el = line.current
    if (!el || calm) return
    let running: Animation[] = []
    const one = <T extends HTMLElement>(q: string) => el.querySelector<T>(q)!
    const go = (e: Element, frames: Keyframe[], duration: number, delay: number, easing = 'cubic-bezier(0.16,1,0.3,1)', fill: FillMode = 'both') => {
      const a = e.animate(frames, { duration, delay, easing, fill })
      running.push(a)
      return a
    }
    play.current = () => {
      if (running.some((a) => a.playState === 'running')) return
      for (const a of running) a.cancel()
      running = []
      let at = 500
      el.querySelectorAll('[data-tile]').forEach((tile) => {
        const [mark, fake, real] = tile.children
        go(mark, [{ transform: 'scaleX(0)', transformOrigin: 'left' }, { transform: 'scaleX(1)', transformOrigin: 'left' }], 220, at)
        go(tile, [{ color: '#f1eee2' }, { color: '#252d10' }], 120, at)
        go(fake, [{ transform: 'perspective(5em) rotateX(0)' }, { transform: 'perspective(5em) rotateX(-90deg)' }], 130, at + 330, 'ease-in')
        go(real, [{ transform: 'perspective(5em) rotateX(90deg)', opacity: 1 }, { transform: 'perspective(5em) rotateX(0)', opacity: 1 }], 260, at + 460)
        go(mark, [{ opacity: 1 }, { opacity: 0 }], 500, at + 1000, 'ease', 'forwards')
        go(tile, [{ color: '#252d10' }, { color: '#f1eee2' }], 500, at + 1000, 'ease', 'forwards')
        at += 260
      })
      // The word closes up and the heart opens in its place.
      const word = one('[data-word]')
      const heart = one('[data-heart]')
      const turn = at + 900
      go(word, [{ transform: 'none', opacity: 1 }, { transform: 'scaleX(0.1)', opacity: 0 }], 260, turn, 'ease-in')
      go(word.parentElement!, [{ width: `${word.offsetWidth}px` }, { width: '1.5em' }], 420, turn + 120)
      go(heart, [{ transform: 'scale(0)' }, { transform: 'scale(1.35)', offset: 0.55 }, { transform: 'scale(1)' }], 520, turn + 220)
      const beat = [1, 1.28, 1, 1.18, 1, 1].map((s, i) => ({ transform: `scale(${s})`, offset: [0, 0.12, 0.26, 0.38, 0.55, 1][i] }))
      const beats = heart.firstElementChild!.animate(beat, { duration: 950, delay: turn + 760, iterations: 2, easing: 'ease-in-out' })
      const ring = heart.lastElementChild!.animate([{ transform: 'scale(0.6)', opacity: 0.8 }, { transform: 'scale(2.6)', opacity: 0 }], { duration: 950, delay: turn + 760, iterations: 2, easing: 'ease-out' })
      running.push(beats, ring)
    }
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      seen.disconnect()
      play.current()
    }, { threshold: 1 })
    seen.observe(el)
    return () => {
      seen.disconnect()
      for (const a of running) a.cancel()
      play.current = () => {}
    }
  }, [calm])

  const look = 'py-2 text-left font-mono text-[clamp(0.85rem,4.3vw,1.7rem)] leading-tight tracking-tight text-ink'
  const text = (
    <span aria-hidden="true" className="whitespace-pre">
      <span className="text-ink-2">Made with </span>
      <span className="relative inline-block text-center align-baseline">
        <span data-word className={`inline-block ${calm ? 'opacity-0' : ''}`}>
          {letters(0, 4, calm)}
        </span>
        <span data-heart className={`absolute inset-0 grid place-items-center ${calm ? '' : '[transform:scale(0)]'}`}>
          <svg viewBox="0 0 24 24" className="col-start-1 row-start-1 size-[1.15em]">
            <path d={HEART} fill="#ee4a38" />
            <path d="M6.200 5.600C4.900 6.100 4.200 7.200 4.300 8.600" fill="none" stroke="#ffb3a0" strokeWidth="1.600" strokeLinecap="round" />
          </svg>
          <svg viewBox="0 0 24 24" className="col-start-1 row-start-1 size-[1.15em] opacity-0">
            <path d={HEART} fill="none" stroke="#ee4a38" strokeWidth="1" />
          </svg>
        </span>
      </span>
      <span className="text-ink-2"> by </span>
      <span className="inline-block">
        {letters(5, 19, calm)}
      </span>
    </span>
  )

  // Without motion there is nothing to play, so it is a line of text and not a button.
  if (calm)
    return (
      <p data-signed className={look}>
        <span className="sr-only">Made with love by Hisham Albaiti</span>
        {text}
      </p>
    )
  return (
    <button
      ref={line}
      data-signed
      type="button"
      aria-label="Made with love by Hisham Albaiti. Play again"
      onClick={() => play.current()}
      onPointerEnter={(e) => e.pointerType === 'mouse' && play.current()}
      className={`group min-h-11 ${look}`}
    >
      {text}
    </button>
  )
}
