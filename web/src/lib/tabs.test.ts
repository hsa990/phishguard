import { expect, it, vi } from 'vitest'
import type { StreamEvent } from './types'

/** Two copies of the page over one storage and one set of locks, as two real tabs have. */
function browser() {
  let stored: string | null = null
  const held = new Set<string>()
  const tabs: Record<string, (e: object) => void>[] = []
  const open = async () => {
    const handlers: (typeof tabs)[number] = {}
    tabs.push(handlers)
    vi.stubGlobal('window', { addEventListener: (kind: string, f: (e: object) => void) => (handlers[kind] = f) })
    vi.stubGlobal('localStorage', {
      getItem: () => stored,
      setItem: (key: string, text: string) => {
        stored = text
        for (const t of tabs) setTimeout(() => t.storage({ key }))
      },
    })
    vi.stubGlobal('navigator', {
      locks: {
        async request(name: string, _: object, use: (l: object | null) => unknown) {
          if (held.has(name)) return use(null)
          held.add(name)
          await use({})
          setTimeout(() => held.delete(name), 20)
        },
        query: async () => ({ held: [...held].map((name) => ({ name })) }),
      },
    })
    vi.resetModules()
    const tab = { ...(await import('./store')), ...(await import('./run')), ...(await import('./api')) }
    return tab
  }
  return { open, saved: () => JSON.parse(stored!) }
}

it('a reset in one tab also ends and empties the other, busy one', async () => {
  // The same storage object serves both, so each tab is told about the other's writes and its own. That is harmless.
  const b = browser()
  const one = await b.open()
  const two = await b.open()
  const encoder = new TextEncoder()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('plan')) return Response.json({ plan: [], emails: {} })
    if (JSON.parse(init.body as string).check) return Response.json({})
    const event: StreamEvent = { kind: 'checkpoint', n: 1, token: 'a', resume: true }
    return new Response(new ReadableStream({ start: (c) => c.enqueue(encoder.encode(JSON.stringify(event) + '\n')) }))
  })
  await one.tryPasscode('x')
  await two.tryPasscode('x')
  void one.startRun('009.eml', false)
  await vi.waitFor(() => expect(two.getState().elsewhere).toEqual(['009.eml']))
  await two.startRun('009.eml', true)
  expect(two.getState().runs['009.eml']).toMatchObject({ status: 'running', blockRequested: false })

  two.resetDemo()
  await vi.waitFor(() => expect(one.getState().runs).toEqual({}))
  await new Promise((r) => setTimeout(r, 500))
  expect(b.saved()).toMatchObject({ runs: {}, audit: [] })
  await vi.waitFor(() => expect([one.getState().elsewhere, two.getState().elsewhere]).toEqual([[], []]), 3000)

  void one.startRun('009.eml', false)
  await vi.waitFor(() => expect(one.getState().runs['009.eml']?.token).toBe('a'))
  expect(one.getState().elsewhere).toEqual([])
  one.stopAll()
  expect(b.saved().runs['009.eml'].status).toBe('paused')
  vi.unstubAllGlobals()
})
