/** Hisham Albaiti's signature as pen strokes, so it can be written on paper and in the footer instead of appearing. */

type P = [number, number]

/** Letters stand on 0, small ones reach 1. A point given twice is where the pen turns sharply. */
const h: P[] = [[0, 0.25], [0.3, 1.05], [0.5, 1.95], [0.42, 2.4], [0.27, 2.1], [0.2, 1.2], [0.15, 0], [0.15, 0], [0.3, 0.68], [0.56, 0.96], [0.7, 0.62], [0.72, 0.14], [0.9, 0.02]]
const i: P[] = [[0, 0.25], [0.24, 0.95], [0.24, 0.95], [0.2, 0.3], [0.34, 0.02]]
const l: P[] = [[0, 0.25], [0.32, 1.15], [0.48, 2], [0.4, 2.42], [0.25, 2.05], [0.19, 1.1], [0.22, 0.24], [0.4, 0.02]]
const a: P[] = [[0, 0.25], [0.4, 0.8], [0.7, 0.86], [0.42, 0.98], [0.14, 0.6], [0.18, 0.12], [0.42, 0.1], [0.68, 0.55], [0.76, 0.94], [0.76, 0.94], [0.7, 0.28], [0.86, 0.02]]

const STROKES: P[][] = [
  // H: two stems, then a bar that runs on into the small letters.
  [[0.05, 1.8], [0.3, 2.28], [0.4, 2.05], [0.3, 1.1], [0.1, 0.1], [-0.12, -0.22]],
  [[1.5, 2.5], [1.36, 1.7], [1.22, 0.7], [1.2, 0.06], [1.02, 0.1], [0.6, 0.72], [0.14, 1.2], [-0.04, 1.06], [0.5, 0.96], [1.3, 1.12], ...at(i, 1.62, 1),
    ...at([[0, 0.25], [0.34, 0.98], [0.34, 0.98], [0.48, 0.5], [0.4, 0.06], [0.14, 0.08], [0.5, 0.02]], 2.16), ...at(h, 2.86), ...at(a, 3.92),
    ...at([[0.06, 0.4], [0.22, 0.95], [0.27, 0.6], [0.22, 0], [0.22, 0], [0.38, 0.72], [0.58, 0.95], [0.68, 0.6], [0.64, 0], [0.64, 0], [0.8, 0.72], [1.02, 0.95], [1.12, 0.6], [1.12, 0.12], [1.34, 0.02], [1.7, 0.3]], 4.94)],
  // A: up, over and down, and its bar runs on as well.
  [[6.7, -0.14], [7.1, 0.6], [7.62, 1.75], [7.86, 2.44], [7.86, 2.44], [7.92, 1.6], [7.98, 0.7], [8.12, 0]],
  [[7.02, 0.72], [7.5, 0.8], [8.2, 0.72], ...at(l, 8.42, 1), ...at([...l.slice(0, 6), [0.18, 0.28], [0.36, 0], [0.62, 0.14], [0.74, 0.54], [0.6, 0.88], [0.5, 0.74], [0.72, 0.64], [0.98, 0.74]], 8.98), ...at(a, 9.98, 1), ...at(i, 10.96),
    ...at([[0, 0.25], [0.3, 1.1], [0.38, 1.75], [0.38, 1.75], [0.24, 0.5], [0.4, 0.02]], 11.4), ...at(i, 11.98, 0),
    // The last letter sweeps out, back under the name, and ends where the heart is.
    [12.66, 0.12], [13.5, 0.62], [14.1, 0.62], [13.6, 0.08], [11.6, -0.5], [8.2, -0.74], [4.8, -0.62], [3.2, -0.42]],
  [[11.36, 1.24], [11.72, 1.32], [12.02, 1.38]],
  [[1.8, 1.44], [1.86, 1.4]],
  [[11.12, 1.44], [11.18, 1.4]],
  [[12.14, 1.5], [12.2, 1.46]],
]

function at(points: P[], x: number, skip = 0): P[] {
  return points.slice(skip).map(([px, py]) => [px + x, py])
}

interface Dot {
  x: number
  y: number
  /** How hard the pen presses, from 0 to 1. */
  w: number
  /** When the pen is here, from 0 to 1 over the whole name. */
  t: number
  /** The pen was lifted before this one. */
  up: boolean
}

const LEAN = 0.24

/** Follows each stroke in small steps. The pen is slower in tight turns and rests a moment between strokes. */
export const DOTS: Dot[] = (() => {
  const dots: Dot[] = []
  let time = 0
  for (const raw of STROKES) {
    const s = raw.map(([x, y]) => [x + y * LEAN, -y] as P)
    let px = 0
    let py = 0
    let dir = 0
    let w = 0.5
    const first = dots.length
    for (let k = 0; k < s.length - 1; k++) {
      const [p0, p1, p2, p3] = [s[Math.max(k - 1, 0)], s[k], s[k + 1], s[Math.min(k + 2, s.length - 1)]]
      if (p1[0] === p2[0] && p1[1] === p2[1]) continue
      const n = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 26))
      for (let j = k ? 1 : 0; j <= n; j++) {
        const u = j / n
        const along = (q: 0 | 1) =>
          0.5 * (2 * p1[q] + (p2[q] - p0[q]) * u + (2 * p0[q] - 5 * p1[q] + 4 * p2[q] - p3[q]) * u * u + (3 * p1[q] - p0[q] - 3 * p2[q] + p3[q]) * u * u * u)
        const [x, y] = [along(0), along(1)]
        const start = dots.length === first
        const step = start ? 0 : Math.hypot(x - px, y - py)
        if (!start && step < 1e-4) continue
        const now = start ? dir : Math.atan2(y - py, x - px)
        const bend = start || dots.length === first + 1 ? 0 : Math.abs(Math.atan2(Math.sin(now - dir), Math.cos(now - dir)))
        time += step * (1 + Math.min(bend * 5, 1.6)) * (Math.abs(x - px) > step * 0.97 ? 0.55 : 1)
        // Down is heavy, up is light.
        const press = start ? 0.45 : 0.34 + 0.66 * Math.max(0, (y - py) / step) ** 1.2
        w += (press - w) * 0.24
        dots.push({ x, y, w, t: time, up: start })
        px = x
        py = y
        dir = now
      }
    }
    // Strokes begin and end thin. A dot is all pressure.
    const len = dots.length - first
    for (let k = 0; k < len; k++) if (raw.length < 3) dots[first + k].w = 1
    else dots[first + k].w *= Math.min(1, 0.45 + k / 9, 0.3 + (len - 1 - k) / 14)
    time += 0.9
  }
  time -= 0.9
  for (const d of dots) d.t /= time
  return dots
})()

const xs = DOTS.map((d) => d.x)
const ys = DOTS.map((d) => d.y)
export const NAME = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }

/** Writes the name from `from` to `to`, in the drawing's own colour. `shade` may colour each piece by its time. */
export function pen(g: CanvasRenderingContext2D, x: number, y: number, size: number, thick: number, from = 0, to = 1, shade?: (t: number) => string) {
  g.lineCap = 'round'
  for (let k = 1; k < DOTS.length; k++) {
    const [a, b] = [DOTS[k - 1], DOTS[k]]
    if (b.up || b.t < from) continue
    if (a.t > to) break
    if (shade) g.strokeStyle = shade(b.t)
    const part = b.t > to ? (to - a.t) / (b.t - a.t) : 1
    g.lineWidth = size * thick * b.w
    g.beginPath()
    g.moveTo(x + (a.x - NAME.x) * size, y + (a.y - NAME.y) * size)
    g.lineTo(x + (a.x + (b.x - a.x) * part - NAME.x) * size, y + (a.y + (b.y - a.y) * part - NAME.y) * size)
    g.stroke()
  }
}

/** Where the pen's tip is at `t`. */
export function tip(t: number): P {
  const d = DOTS.find((q) => q.t >= t) ?? DOTS[DOTS.length - 1]
  return [d.x - NAME.x, d.y - NAME.y]
}
