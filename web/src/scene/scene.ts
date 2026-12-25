import { camera, mul, place, start, through } from './gl'
import { back, ballot, type Box, fontsReady, front, glyph, request, reverse, SHEET, signature, strip } from './pages'

const TAN = Math.tan((16 * Math.PI) / 180)
const W = 1
const H = 1.25
const UNIT = W / SHEET.w

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (t: number) => {
  const x = clamp(t)
  return x * x * x * (x * (x * 6 - 15) + 10)
}
const out = (t: number) => 1 - (1 - clamp(t)) ** 4

/** How each chapter is seen. `w` and `h` are what must fit in the part of the screen the text leaves free. */
interface Shot {
  w: number
  h: number
  yaw: number
  pitch: number
  roll: number
  /** 0 looks at the middle of the sheet, 1 at the sender, 2 at the link, 3 at the signature. */
  at: 0 | 1 | 2 | 3
  radius: number
  ambient: number
  z: number
}
const SHOTS: Shot[] = [
  { w: 1.02, h: 1.3, yaw: -0.4, pitch: -0.24, roll: 0.06, at: 0, radius: 0.36, ambient: 0.56, z: 0 },
  { w: 0.44, h: 0.42, yaw: -0.3, pitch: -0.2, roll: 0.035, at: 1, radius: 0.34, ambient: 0.44, z: 0 },
  { w: 0.84, h: 0.5, yaw: 0.26, pitch: -0.24, roll: -0.03, at: 2, radius: 0.52, ambient: 0.44, z: 0 },
  { w: 1.3, h: 1.3, yaw: Math.PI + 0.3, pitch: -0.12, roll: -0.04, at: 0, radius: 1.1, ambient: 0.36, z: -0.35 },
  { w: 1.24, h: 1.24, yaw: Math.PI - 0.22, pitch: -0.1, roll: 0.03, at: 0, radius: 1.2, ambient: 0.3, z: -0.4 },
  { w: 0.74, h: 0.5, yaw: Math.PI * 2 - 0.24, pitch: -0.26, roll: 0.045, at: 3, radius: 0.4, ambient: 0.4, z: 0 },
]

/** From the sheet's drawing grid to its own space, with the middle at 0. */
const local = (b: Box) => ({ x: (b.x + b.w / 2) * UNIT - W / 2, y: H / 2 - (b.y + b.h / 2) * UNIT, w: b.w * UNIT, h: b.h * UNIT })
const pad = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - 12, w: b.w + by * 2, h: b.h + 24 })

export interface Scene {
  /** Which chapter is in view. Fractions stand between two of them. */
  chapter(p: number): void
  /** Where the lamp is held, in the canvas's own space from -1 to 1. Null lets go of it. */
  hold(at: { x: number; y: number } | null): void
  resize(): void
  run(on: boolean): void
  /** Where the sheet stands on the screen now. */
  sheet(): { x: number; y: number; width: number; height: number }
  end(): void
}

export async function createScene(view: HTMLCanvasElement, wide: () => boolean, gone: () => boolean): Promise<Scene> {
  const gl = view.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
  if (!gl) throw new Error('No WebGL 2')
  await fontsReady()
  const { set, draw, texture } = await start(gl)

  // Freeing it takes a moment, so that waits until the next screen has come to rest.
  const free = () => setTimeout(() => gl.getExtension('WEBGL_lose_context')?.loseContext(), 900)
  const breathe = async () => {
    await new Promise((r) => setTimeout(r))
    if (!gone()) return
    free()
    throw new Error('The home page was left')
  }
  const fine = innerWidth >= 1024 ? 1.28 : 0.9
  const one = front(fine)
  const domain = local(pad(one.domain, 14))
  const link = local(pad(one.link, 14))
  const zero = one.domain.w / 13
  const zeroAt = { x: (one.domain.x + zero * 6.5) * UNIT - W / 2, y: domain.y }
  // Drawings go up one at a time, so the page stays usable while they do.
  const send = async (make: () => HTMLCanvasElement) => {
    const t = texture(make())
    await breathe()
    return t
  }
  const pages = [await send(() => one.art), await send(() => one.ink)]
  const two = back(fine)
  await breathe()
  pages.push(await send(() => two.art), await send(() => two.ink))
  const sign = signature(fine * 1.25)
  await breathe()
  pages.push(await send(() => sign.art))
  const signed = local(sign.box)
  const heart = local(sign.heart)
  const cards = {
    domain: await send(() => strip('micros0ft.com', pad(one.domain, 14), 2.6)),
    link: await send(() => strip('hxxp://192[.]168[.]44[.]9/m365/login', pad(one.link, 14), 1.8)),
    zero: await send(() => glyph('0')),
    letter: await send(() => glyph('o')),
    ballots: [await send(() => ballot(1)), await send(() => ballot(2)), await send(() => ballot(3))],
    reverse: await send(reverse),
    request: await send(request),
  }

  let aim = 0
  let p = 0
  let held: { x: number; y: number } | null = null
  const tilt = { x: 0, y: 0 }
  const lamp = { x: 0.1, y: 0.2 }
  let born = 0
  let before = 0
  let calm = 0
  let onZero = 0
  let written = 0
  let beating = 0
  let frame = 0
  let on = false
  let sharpness = Math.min(devicePixelRatio, 2)
  let slow = 0
  let where = { x: 0, y: 0, width: 0, height: 0 }

  const resize = () => {
    const w = Math.round(view.clientWidth * sharpness)
    const h = Math.round(view.clientHeight * sharpness)
    if (view.width !== w || view.height !== h) {
      view.width = w
      view.height = h
      gl.viewport(0, 0, w, h)
    }
    wake()
  }

  function paint(now: number) {
    frame = 0
    if (!born) born = before = now
    const raw = now - before
    const dt = Math.min(raw, 50) / 1000
    before = now
    // A slow device gets fewer pixels instead of fewer pictures.
    if (now - born > 1500 && raw < 200) {
      slow = mix(slow, raw, 0.06)
      if (slow > 26 && sharpness > 0.8) {
        sharpness = Math.max(0.75, sharpness * 0.75)
        slow = 0
        born = now - 1500
        resize()
      }
    }
    const age = (now - born) / 1000
    calm += dt
    p += (aim - p) * (1 - Math.exp(-dt * 6.5))
    if (Math.abs(aim - p) < 0.0004) p = aim
    else calm = Math.min(calm, 4)

    const big = wide()
    const aspect = view.width / view.height
    const i = Math.min(Math.floor(p), SHOTS.length - 2)
    const t = ease(p - i)
    const [a, b] = [SHOTS[i], SHOTS[i + 1]]
    const get = (k: 'w' | 'h' | 'yaw' | 'pitch' | 'roll' | 'radius' | 'ambient' | 'z') => mix(a[k], b[k], t)
    const entry = out(age / 1.9)
    const light = out((age - 0.35) / 1.3)

    const follow = 1 - Math.exp(-dt * 5)
    const idle = Math.exp(-calm / 3)
    tilt.x += ((held?.x ?? 0) - tilt.x) * follow
    tilt.y += ((held?.y ?? 0) - tilt.y) * follow
    const yaw = get('yaw') + tilt.x * 0.13 + Math.sin(age * 0.7) * 0.02 * idle + (1 - entry) * 0.7
    const pitch = get('pitch') - tilt.y * 0.1 + Math.cos(age * 0.55) * 0.015 * idle - (1 - entry) * 1.15
    // The page swings towards the reader while it turns over, so it never cuts through the desk.
    const over = p > 4 ? p - 4 : p - 2
    const turning = over > 0 && over < 1 ? Math.sin(over * Math.PI) : 0
    const paper = place(0, (1 - entry) * -0.35, get('z') + turning * 0.35 - (1 - entry) * 0.5, pitch, yaw, get('roll'))

    const spot = (s: Shot): [number, number, number] =>
      s.at === 1 ? through(paper, domain.x, domain.y, 0.05) : s.at === 3 ? through(paper, signed.x - 0.01, signed.y + 0.02, 0.05) : s.at === 2 ? through(paper, link.x, link.y, 0.05) : [0, 0, 0]
    const [sa, sb] = [spot(a), spot(b)]
    const look = sa.map((v, k) => mix(v, sb[k], t))
    // On a phone the first screen carries the most text, so the page stands smaller and higher there.
    const first = big ? 0 : 1 - clamp(p)
    const [sx, sy] = big ? [0.46, 0] : [0, 0.4 + first * 0.08]
    const room = big ? [0.47, 0.86] : [0.9, 0.5 - first * 0.09]
    const far = Math.max(get('w') / (2 * TAN * aspect * room[0]), get('h') / (2 * TAN * room[1]))
    const eye = [look[0] + tilt.x * 0.02, look[1] + tilt.y * 0.02, look[2] + far]

    // Nobody holds the lamp: it passes over the sender and the link once, then rests on the sender.
    const tour = through(paper, ...((age < 2.6 ? [domain.x, domain.y] : age < 4.6 ? [link.x, link.y] : [domain.x, domain.y]) as [number, number]), 0)
    let to = [tour[0], tour[1]]
    if (held) to = [eye[0] + (held.x - sx) * TAN * aspect * far, eye[1] + (held.y - sy) * TAN * far]
    const lock = ease(p) * 0.82
    to = [mix(to[0], look[0], lock), mix(to[1], look[1], lock)]
    // The name is written while its page is in view, and taken back when it is left.
    const signing = clamp((p - 4.55) / 0.3)
    written = signing === 1 ? Math.min(written + dt / 3.4, 1.6) : Math.max(written - dt * 2.2, 0)
    const busy = signing * (written < 1.02 ? 1 : 0)
    if (signing) {
      const [x, y] = sign.pen(Math.min(written, 1))
      const at = local({ x, y, w: 0, h: 0 })
      const end = written < 1.02 ? at : heart
      const [tx, ty] = through(paper, end.x, end.y, 0)
      const pull = signing * (busy ? 0.9 : held ? 0.25 : 0.75)
      to = [mix(to[0], tx, pull), mix(to[1], ty, pull)]
      if (busy) calm = Math.min(calm, 1)
    }
    const quick = 1 - Math.exp(-dt * (busy ? 9 : held ? 11 : 3.2))
    lamp.x += (to[0] - lamp.x) * quick
    lamp.y += (to[1] - lamp.y) * quick

    const seen = camera(eye[0], eye[1], eye[2], TAN, aspect, sx, sy)
    gl!.clearColor(0.0824, 0.098, 0.0745, 1)
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT)
    // It swells out of the paper once the name is there, then beats: two knocks and a rest. The lamp close to it makes it race.
    const born2 = clamp((written - 1.02) / 0.22)
    const grown = born2 && 1 + 2.2 * (born2 - 1) ** 3 + 1.2 * (born2 - 1) ** 2
    const [hx, hy] = through(paper, heart.x, heart.y, 0)
    const near = held ? clamp(1.6 - Math.hypot(lamp.x - hx, lamp.y - hy) * 9) : 0
    beating = born2 ? beating + dt * (1.05 + near * 0.9) : 0
    const knock = beating % 1
    const rest = clamp((12 - calm) / 1.5)
    const beat = (Math.exp(-(((knock - 0.1) / 0.055) ** 2)) + 0.62 * Math.exp(-(((knock - 0.31) / 0.065) ** 2))) * rest
    const warm = grown * (0.55 + beat * 0.65)
    const ripple = clamp((knock - 0.08) / 0.7)
    const heartSize = heart.w * 1.15 * grown * (1 + beat * 0.17)
    const up = [ease(1 - Math.abs(p - 1) * 1.25), ease(1 - Math.abs(p - 2) * 1.25)]
    const lift = [up[0] * 0.075, up[1] * 0.075]
    set({
      view: seen, eye, lamp: [lamp.x, lamp.y, 0.75 + get('z')], radius: get('radius'), power: light, ambient: get('ambient') * (0.35 + 0.65 * light), open: 1 - ease((p - 4.3) / 0.5), seen: entry,
      cut: [domain.x, domain.y, domain.w / 2, domain.h / 2, link.x, link.y, link.w / 2, link.h / 2], rise: lift,
      shade: [0.1, -0.12, (W / 2) * Math.max(Math.abs(Math.cos(yaw)), 0.12), (H / 2) * Math.cos(pitch)], shadeTurn: [Math.cos(get('roll')), Math.sin(get('roll'))],
      bend: 0, wave: 0, signed: [signed.x, signed.y, signed.w / 2, signed.h / 2], written: Math.min(written, 1.6) * 1.06, heartAt: [heart.x, heart.y, heartSize], warm, ripple,
    })
    draw([], { kind: 1, model: place(0, 0, -0.75), size: [14, 14] })
    const curl = 0.09 + turning * 0.3 + (1 - entry) * 0.5
    draw(pages, { kind: 0, model: paper, size: [W, H], bend: curl, wave: 0.006 * idle + turning * 0.05 })

    // The page is slightly bent, so a strip starts from the page's real height at that point.
    const raised = (x: number, y: number) => curl * (x * x * 1.1 + y * y * 0.5 + x * y * 0.7)
    const flat = { kind: 2, bend: curl, wave: 0 }
    ;[domain, link].forEach((s, k) => {
      if (lift[k] < 0.0015) return
      const at = mul(paper, place(s.x, s.y, raised(s.x, s.y) + lift[k], up[k] * -0.06, up[k] * (k ? -0.05 : 0.09), 0, 1 + up[k] * 0.05))
      const art = k ? cards.link : cards.domain
      draw([art, art, art, art], { ...flat, bend: 0, model: at, size: [s.w, s.h] })
      if (k) return
      // The zero stands up from its strip and shows the letter it pretends to be.
      const show = clamp((p - 0.62) / 0.5)
      onZero = Math.abs(p - 1) < 0.35 ? onZero + dt : 0
      const turn = (ease((onZero - 0.9) / 0.7) - ease((onZero - 2.6) / 0.7)) * Math.PI
      const tile = mul(at, place((zeroAt.x - s.x), 0.002 + ease(show) * 0.062, 0.012 + ease(show) * 0.05, 0, turn, 0, ease(show)))
      if (show > 0.01) draw([cards.zero, cards.zero, cards.letter, cards.letter], { ...flat, bend: 0, model: tile, size: [0.056, 0.0728] })
    })

    if (heartSize > 0.001) draw([], { kind: 3, model: mul(paper, place(heart.x, heart.y, raised(heart.x, heart.y) + 0.006 + grown * 0.014, 0.1, Math.sin(age * 0.9) * 0.22 * rest, -0.05)), size: [heartSize, heartSize] })

    // Three separate votes, then what the agent asks for. Both are gone before the page turns back.
    const votes = p - 2.45
    const leave = ease((p - 4) / 0.36)
    if (votes > 0 && leave < 1) {
      const away = ease(p - 3)
      cards.ballots.forEach((art, k) => {
        const come = out((votes - k * 0.06) / 0.34)
        if (come <= 0) return
        const flip = ease((votes - 0.18 - k * 0.07) / 0.18)
        const side = k - 1
        const x = mix(side * 0.43, side * 0.3, away)
        const y = mix(mix(-1.5, -0.04 + Math.abs(side) * -0.03, come), 0.36 - Math.abs(side) * 0.02, away) + leave * (1.5 + k * 0.12)
        const m = place(x, y, mix(0.28 + (1 - come) * 0.5, 0.05, away) + leave * 0.7, (1 - come) * 0.9 - 0.06, (1 - flip) * Math.PI + side * -0.13 + tilt.x * 0.12, side * -0.05, mix(1, 0.72, away))
        draw([art, art, cards.reverse, cards.reverse], { kind: 2, model: m, size: [0.4, 0.5], bend: (1 - come) * 0.6, wave: 0 })
      })
      const ask = out((p - 3.3) / 0.6)
      if (ask > 0)
        draw([cards.request, cards.request, cards.request, cards.request], {
          kind: 2, size: [1.12, 0.5227], bend: (1 - ask) * 0.4, wave: 0,
          model: place(0, mix(-1.5, -0.2, ask) + Math.sin(age * 1.1) * 0.008 * idle - leave * 1.6, 0.34 + leave * 0.6, (1 - ask) * 1.1 - 0.08 - tilt.y * 0.06, tilt.x * 0.1 + 0.1, 0.012),
        })
    }

    // The sheet's own rectangle, for the next screen to grow out of.
    const px = (cx: number, cy: number) => {
      const [x, y, z] = through(paper, cx, cy, 0)
      const d = eye[2] - z
      return [((x - eye[0]) / (d * TAN * aspect) + sx + 1) / 2, (1 - (y - eye[1]) / (d * TAN) - sy) / 2]
    }
    const corners = [px(-W / 2, H / 2), px(W / 2, H / 2), px(-W / 2, -H / 2), px(W / 2, -H / 2)]
    const xs = corners.map((c) => c[0] * view.clientWidth)
    const ys = corners.map((c) => c[1] * view.clientHeight)
    where = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }

    // Nothing moves any more: stop drawing until something does.
    if (on && !frame && (calm < 12 || age < 14)) frame = requestAnimationFrame(paint)
  }

  function wake() {
    calm = 0
    if (on && !frame) {
      before = performance.now()
      frame = requestAnimationFrame(paint)
    }
  }

  return {
    chapter(next) {
      if (next === aim) return
      aim = next
      wake()
    },
    hold(at) {
      held = at
      wake()
    },
    resize,
    run(next) {
      on = next
      if (on) wake()
      else {
        cancelAnimationFrame(frame)
        frame = 0
      }
    },
    sheet: () => where,
    end() {
      on = false
      cancelAnimationFrame(frame)
      free()
    },
  }
}
