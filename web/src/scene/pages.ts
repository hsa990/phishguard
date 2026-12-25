/** Draws what the 3D scene shows: both sides of the sheet, the lifted strips, the ballots, the action card and the signature. */
import { NAME, pen, tip } from '../lib/signature'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Page {
  art: HTMLCanvasElement
  /** White where a check pointed to something. Only the lamp makes it visible. */
  ink: HTMLCanvasElement
}

const MONO = '"Atkinson Hyperlegible Mono Variable", Consolas, monospace'
const SANS = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif'
const SERIF = 'Georgia, "Noto Serif", serif'

/** The sheet is drawn on a grid of 1600 by 2000, whatever the texture's real size. */
export const SHEET = { w: 1600, h: 2000 }

function canvas(w: number, h: number, scale: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = Math.round(w * scale)
  c.height = Math.round(h * scale)
  const g = c.getContext('2d')!
  g.scale(scale, scale)
  g.textBaseline = 'alphabetic'
  return [c, g]
}

function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, spacing = 0): Box {
  g.font = font
  g.fillStyle = color
  g.letterSpacing = `${spacing}px`
  g.fillText(text, x, y)
  const size = Number(/(\d+)px/.exec(font)![1])
  return { x, y: y - size * 0.86, w: g.measureText(text).width, h: size * 1.12 }
}

/** Writes a line in pieces. A piece that starts with `*` is evidence, and its place is returned. */
function line(g: CanvasRenderingContext2D, pieces: string[], x: number, y: number, font: string, color: string, spacing = 0): Box[] {
  const found: Box[] = []
  for (const piece of pieces) {
    const marked = piece.startsWith('*')
    const box = write(g, marked ? piece.slice(1) : piece, x, y, font, color, spacing)
    if (marked) found.push(box)
    x += box.w
  }
  return found
}

function sheet(scale: number, name: string, subject: string[], draw: (g: CanvasRenderingContext2D) => Box[]): Page & { marks: Box[] } {
  const [art, g] = canvas(SHEET.w, SHEET.h, scale)
  g.fillStyle = '#f1eee2'
  g.fillRect(0, 0, SHEET.w, SHEET.h)
  g.fillStyle = '#eae5d6'
  g.fillRect(0, 0, SHEET.w, 440)
  g.fillRect(0, 1860, SHEET.w, 140)
  g.fillStyle = '#c6c0ad'
  for (const y of [440, 780, 1858]) g.fillRect(0, y, SHEET.w, 3)
  write(g, 'Reported message', 100, 110, `38px ${MONO}`, '#50573f', 1)
  g.textAlign = 'right'
  write(g, name, 1500, 110, `38px ${MONO}`, '#50573f', 1)
  g.textAlign = 'left'
  subject.forEach((t, i) => write(g, t, 96, 240 + i * 122, `124px ${SERIF}`, '#23261b', -5))
  write(g, 'Links and images stay disabled.', 100, 1943, `38px ${SANS}`, '#50573f')
  const marks = draw(g)

  const [ink, m] = canvas(SHEET.w, SHEET.h, scale / 2)
  m.fillStyle = '#000'
  m.fillRect(0, 0, SHEET.w, SHEET.h)
  m.fillStyle = '#fff'
  for (const b of marks) m.fillRect(b.x - 8, b.y, b.w + 16, b.h)
  return { art, ink, marks }
}

/** Case 004. Its two strongest signs are the ones that lift off the page. */
export function front(scale: number) {
  const page = sheet(scale, 'Case 004', ['Your password', 'expires today, act now'], (g) => {
    write(g, 'From', 100, 548, `46px ${SANS}`, '#50573f')
    write(g, 'Microsoft 365', 260, 548, `50px ${MONO}`, '#23261b')
    const [domain] = line(g, ['<security@', '*micros0ft.com', '>'], 260, 632, `66px ${MONO}`, '#23261b')
    write(g, 'To', 100, 722, `46px ${SANS}`, '#50573f')
    write(g, 'hisham@company.com', 260, 722, `50px ${MONO}`, '#23261b')
    const text = `54px ${SANS}`
    const a = line(g, ['Your Microsoft 365 ', '*password', ' ', '*expires today', '.'], 100, 910, text, '#23261b')
    const b = line(g, ['*Act now', ' to keep access.'], 100, 990, text, '#23261b')
    write(g, 'Reset your password:', 100, 1150, text, '#23261b')
    const [link] = line(g, ['*hxxp://192[.]168[.]44[.]9/m365/login'], 100, 1246, `60px ${MONO}`, '#23261b')
    write(g, 'Microsoft Account Team', 100, 1420, text, '#23261b')
    return [domain, link, ...a, ...b]
  })
  return { ...page, domain: page.marks[0], link: page.marks[1] }
}

/** Case 009, the email in the recorded run. */
export function back(scale: number): Page {
  return sheet(scale, 'Case 009', ['Quick favour, need', 'this handled today'], (g) => {
    write(g, 'From', 100, 548, `46px ${SANS}`, '#50573f')
    const who = line(g, ['*Ahmed Zahrani (CEO)'], 330, 548, `50px ${MONO}`, '#23261b')
    const from = line(g, ['<a.zahrani.office@', '*gmail.com', '>'], 330, 626, `50px ${MONO}`, '#23261b')
    write(g, 'Reply to', 100, 722, `46px ${SANS}`, '#50573f')
    const reply = line(g, ['*finance.approvals@zahrani-office.com'], 330, 722, `50px ${MONO}`, '#23261b')
    const text = `50px ${SANS}`
    const rows = [
      ['Hisham,'],
      [],
      ['I am in back to back meetings with the board today'],
      ['so I cannot take calls.'],
      [],
      ['We need to process a payment to a new supplier'],
      ['before close of business.'],
      [],
      ['Please ', '*make a payment', ' ', '*today', ' and confirm once done.'],
      ['Keep this between us for now, the acquisition is'],
      ['confidential.'],
      [],
      ['Ahmed Zahrani'],
    ]
    return [...who, ...from, ...reply, ...rows.flatMap((r, i) => line(g, r, 100, 890 + i * 70, text, '#23261b'))]
  })
}

/** A strip of the page, cut out and lit. Drawn larger than the page because the camera comes close to it. */
export function strip(text: string, box: Box, scale: number): HTMLCanvasElement {
  const [c, g] = canvas(box.w, box.h, scale)
  g.fillStyle = '#d9f36c'
  g.fillRect(0, 0, box.w, box.h)
  g.fillStyle = '#4a5d0c'
  g.fillRect(0, box.h - 5, box.w, 5)
  const size = Math.round((box.h - 24) / 1.12)
  write(g, text, 14, 12 + size * 0.86, `600 ${size}px ${MONO}`, '#1c2405')
  return c
}

export function glyph(text: string): HTMLCanvasElement {
  const [c, g] = canvas(200, 260, 2)
  g.fillStyle = '#252d10'
  g.fillRect(0, 0, 200, 260)
  g.strokeStyle = '#d5f560'
  g.lineWidth = 8
  g.strokeRect(4, 4, 192, 252)
  g.textAlign = 'center'
  write(g, text, 100, 192, `700 210px ${MONO}`, '#d5f560')
  return c
}

const LOGO = 'M48 62h416v221L256 451 48 283zM100 127v52l156 129 156-129v-52L256 230zM256 139l39 39-39 39-39-39z'

export function ballot(n: number): HTMLCanvasElement {
  const [c, g] = canvas(400, 500, 1.6)
  g.fillStyle = '#1e241a'
  g.fillRect(0, 0, 400, 500)
  g.strokeStyle = '#6f7d62'
  g.lineWidth = 5
  g.strokeRect(2.5, 2.5, 395, 495)
  write(g, `Sample ${n}`, 36, 78, `38px ${MONO}`, '#bec8b5')
  g.fillStyle = '#ffb3a0'
  g.save()
  g.translate(140, 150)
  g.scale(6, 6)
  g.fill(new Path2D('M6.3 1h7.4L19 6.3v7.4L13.7 19H6.3L1 13.7V6.3z'))
  g.strokeStyle = '#1e241a'
  g.lineWidth = 2.4
  g.stroke(new Path2D('M10 5v6.2M10 13.6v1.6'))
  g.restore()
  g.textAlign = 'center'
  write(g, 'Phishing', 200, 404, `700 72px ${SANS}`, '#ffb3a0', -2)
  return c
}

export function reverse(): HTMLCanvasElement {
  const [c, g] = canvas(400, 500, 1.6)
  g.fillStyle = '#252d10'
  g.fillRect(0, 0, 400, 500)
  g.strokeStyle = '#718a3f'
  g.lineWidth = 5
  g.strokeRect(18, 18, 364, 464)
  g.translate(104, 150)
  g.scale(0.375, 0.375)
  g.fillStyle = '#d5f560'
  g.fill(new Path2D(LOGO), 'evenodd')
  return c
}

export function request(): HTMLCanvasElement {
  const [c, g] = canvas(1200, 560, 1.5)
  g.fillStyle = '#1e241a'
  g.fillRect(0, 0, 1200, 560)
  g.fillStyle = '#d5f560'
  g.fillRect(0, 0, 1200, 10)
  write(g, 'Proposed action', 60, 98, `38px ${MONO}`, '#d5f560', 1)
  write(g, 'Quarantine this email?', 58, 196, `700 88px ${SANS}`, '#f1eee2', -3)
  write(g, 'It moves out of the inbox. Nothing is deleted.', 60, 270, `44px ${SANS}`, '#bec8b5')
  g.fillStyle = '#464f40'
  g.fillRect(60, 330, 1080, 3)
  g.fillStyle = '#d5f560'
  g.save()
  g.translate(84, 434)
  g.rotate(Math.PI / 4)
  g.fillRect(-16, -16, 32, 32)
  g.restore()
  write(g, 'Waiting for a person', 130, 452, `700 54px ${SANS}`, '#f1eee2', -1)
  return c
}

/** Where the signature goes: the empty corner under the message. */
const SIGNED: Box = { x: 450, y: 1470, w: 1100, h: 380 }
const WIDTH = 960
const LETTER = WIDTH / NAME.w
const NAME_AT = { x: SIGNED.x + 90, y: SIGNED.y + 140 }
/** The words before the name take this share of the writing. */
const WORDS = 0.16

/**
 * The signature. Red says when each part is written, green is the ink itself and blue a soft edge around it.
 * Red is drawn wider than the ink, so the edge of a letter never appears before its middle.
 */
export function signature(scale: number) {
  const [art, g] = canvas(SIGNED.w, SIGNED.h, scale)
  g.fillStyle = '#000'
  g.fillRect(0, 0, SIGNED.w, SIGNED.h)
  const tone = (t: number, ink: number, edge: number) => `rgb(${Math.round(4 + t * 251)},${ink},${edge})`
  const words: [string, number, number][] = []
  g.font = `italic 66px ${SERIF}`
  let x = NAME_AT.x - SIGNED.x + 40
  let heart = 0
  for (const letter of 'Made with \u2665 by') {
    if (letter === '\u2665') {
      heart = x + 50
      x += 116
      continue
    }
    words.push([letter, x, (words.length / 11) * WORDS * 0.9])
    x += g.measureText(letter).width
  }
  const at = [NAME_AT.x - SIGNED.x, NAME_AT.y - SIGNED.y, LETTER] as const
  const time = (t: number) => WORDS + t * (1 - WORDS)
  g.lineJoin = 'round'
  for (const [wide, ink, edge] of [[34, 0, 70], [20, 0, 170], [0, 255, 255]]) {
    for (const [letter, lx, t] of words) {
      g.fillStyle = g.strokeStyle = tone(t, ink, edge)
      g.lineWidth = wide
      if (wide) g.strokeText(letter, lx, 92)
      g.fillText(letter, lx, 92)
    }
    if (!wide) pen(g, ...at, 0.135, 0, 1, (t) => tone(time(t), ink, edge))
    else {
      // The same width all along, so it stays outside the thin parts too.
      g.lineCap = 'round'
      pen(g, ...at, 0.135 + wide / LETTER, 0, 1, (t) => tone(time(t), ink, edge))
    }
  }
  return {
    art,
    box: SIGNED,
    heart: { x: SIGNED.x + heart - 40, y: SIGNED.y + 22, w: 104, h: 104 } as Box,
    /** Where the pen is on the sheet when this much has been written. */
    pen(t: number): [number, number] {
      if (t < WORDS) return [NAME_AT.x + 40 + (t / WORDS) * (x - 130), SIGNED.y + 72]
      const [px, py] = tip((t - WORDS) / (1 - WORDS))
      return [NAME_AT.x + px * LETTER, NAME_AT.y + py * LETTER]
    },
  }
}

export async function fontsReady(): Promise<void> {
  await Promise.all([`700 40px ${MONO}`, `40px ${MONO}`, `700 40px ${SANS}`, `40px ${SANS}`].map((f) => document.fonts.load(f, 'a0'))).catch(() => {})
}
