import { stageStarts } from './timeline'
import type { Recording } from './types'

const files = import.meta.glob('../../recorded/*.json', { import: 'default' }) as Record<string, () => Promise<Recording>>
const load = Object.values(files)[0]

let ready: Recording | null = null
let coming: Promise<Recording> | null = null

export const hasRecording = !!load
/** The email in the recording. Known from its file's name, before anything is loaded. */
export const RECORDED = `${/([^/]+)\.json$/.exec(Object.keys(files)[0] ?? '')?.[1] ?? ''}.eml`

/** Fetched once, ahead of time where possible, so the recorded run opens without a wait. */
export function fetchRecording(): Promise<Recording> {
  coming ??= load().then(
    (r) => {
      stageStarts(r.events)
      return (ready = r)
    },
    (e) => {
      coming = null
      throw e
    },
  )
  return coming
}
export const readyRecording = (): Recording | null => ready
