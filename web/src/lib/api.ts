import type { StreamEvent } from './types'

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

const PASS = 'phishguard.passcode'
let passcode = ''
try {
  passcode = sessionStorage.getItem(PASS) ?? ''
} catch {
  // Storage is switched off. The passcode is asked for again after a reload.
}
let ask: (() => Promise<boolean>) | null = null

/** The passcode dialog registers itself here. */
export function onPasscodeNeeded(handler: (() => Promise<boolean>) | null): void {
  ask = handler
}

export function forgetPasscode(): void {
  setPasscode('')
}

function setPasscode(value: string): void {
  passcode = value
  try {
    if (value) sessionStorage.setItem(PASS, value)
    else sessionStorage.removeItem(PASS)
  } catch {
    // Kept in memory only.
  }
}

async function send(endpoint: string, body: object, signal?: AbortSignal, code = passcode): Promise<Response> {
  let reply: Response
  try {
    reply = await fetch(`/api/${endpoint}`, {
      method: 'POST',
      // Headers can only carry plain ASCII, so the passcode is escaped here and read back on the server.
      headers: { 'Content-Type': 'application/json', 'X-Demo-Passcode': encodeURIComponent(code) },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    throw new ApiError('offline', 'The server could not be reached. Check that it is running, then try again.', 0)
  }
  if (!reply.ok) {
    const data = await reply.json().catch(() => null)
    throw new ApiError(
      data?.code ?? 'server',
      data?.message ??
        (reply.status >= 500
          ? 'The server could not be reached. Check that it is running, then try again.'
          : 'The server refused the request.'),
      reply.status,
    )
  }
  return reply
}

/** Checks a passcode with the server and keeps it for this tab if it is right. */
export async function tryPasscode(value: string): Promise<void> {
  await send('start', { check: true }, undefined, value)
  setPasscode(value)
}

/** Asks for the passcode if this tab has none yet. False if the visitor closed the question. */
export async function hasPasscode(): Promise<boolean> {
  return !!passcode || !!(await ask?.())
}

export async function postJson<T>(endpoint: string, body: object): Promise<T> {
  return (await send(endpoint, body)).json()
}

/** Reads one JSON event per line, as the agent works. */
export async function postStream(
  endpoint: string,
  body: object,
  signal: AbortSignal,
  onEvent: (e: StreamEvent) => void,
  onSend: () => void,
): Promise<void> {
  if (!(await hasPasscode())) throw new ApiError('passcode', 'Enter the demo passcode to run the agent.', 401)
  onSend()
  let reply: Response
  try {
    reply = await send(endpoint, body, signal)
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'passcode') throw e
    forgetPasscode()
    if (!(await ask?.())) throw e
    onSend()
    reply = await send(endpoint, body, signal)
  }
  const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { value, done } = await reader.read()
    rest += value ?? ''
    const lines = rest.split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line))
    if (done) return
  }
}
