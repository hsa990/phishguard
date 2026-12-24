import { useEffect, useMemo, useState } from 'react'
import { ApprovalCard } from '../components/Outcome'
import { Button, Empty } from '../components/ui'
import { dateTime, duration } from '../lib/format'
import { buildView, collectFindings } from '../lib/timeline'
import type { Recording } from '../lib/types'
import { Stage } from './Investigate'

const files = import.meta.glob('../../recorded/*.json', { import: 'default' }) as Record<string, () => Promise<Recording>>
const LONGEST_WAIT = 1800
const SPEEDS = [1, 2, 4]

export function Recorded() {
  const load = Object.values(files)[0]
  const [recording, setRecording] = useState<Recording | null>(null)
  const [failed, setFailed] = useState(false)
  const [shown, setShown] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)

  useEffect(() => {
    load?.().then(setRecording, () => setFailed(true))
  }, [load])

  const total = recording?.events.length ?? 0
  const next = recording?.events[shown]

  useEffect(() => {
    if (!recording || !playing || !next) return
    const before = recording.events[shown - 1]
    const gap = before ? next.t - before.t : 400
    // Waiting for the model is cut short. A decision is held long enough to read.
    const wait = before?.kind === 'approval' ? 2600 : Math.min(Math.max(gap, 350), LONGEST_WAIT)
    const timer = setTimeout(() => setShown(shown + 1), wait / speed)
    return () => clearTimeout(timer)
  }, [recording, playing, next, shown, speed])

  const events = useMemo(() => recording?.events.slice(0, shown) ?? [], [recording, shown])
  const view = useMemo(() => buildView(events), [events])
  const findings = useMemo(() => collectFindings(events), [events])

  if (!load || failed)
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="mb-6 text-5xl">Recorded run</h1>
        <Empty title={failed ? 'The recording could not be loaded' : 'No run has been recorded yet'}>
          {failed
            ? 'Reload the page to try again.'
            : 'A recording is made from a real run with the live model, so there is nothing to show until one has been saved.'}
        </Empty>
      </div>
    )
  if (!recording) return <p role="status" className="p-10 text-center">Loading the recording</p>

  const pending = view.items.at(-1)
  const asking = pending?.type === 'action' && pending.approved === null
  const reply = asking && next?.kind === 'action_result' ? next.approved : true
  const real = recording.events.at(-1)?.t ?? 0

  return (
    <div className="flex flex-col lg:tall:h-[calc(100dvh-3.75rem)]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-[#6a5540] bg-[#342a1e] px-4 py-2 sm:px-6">
        <p>
          <strong>This is a recording.</strong> Real output from {recording.model} on {dateTime(recording.recorded_at)}. The
          run took {duration(real)}, and long waits are shortened here.
          {recording.approved_by === 'a script' && ' A script approved each action. In a live run, a person does.'}
        </p>
      </div>
      <Stage
        email={recording.email}
        name={recording.name}
        kicker="Recorded run"
        findings={findings}
        source="Found by the agent during the recorded run"
        started
        events={events}
        view={view}
        live={playing && !!next && !asking}
        date={new Date(recording.recorded_at)}
        heading="Recorded run"
        approver={recording.approved_by}
        status={
          <div className="flex flex-wrap items-center gap-2">
            {next ? (
              <Button look="secondary" onClick={() => setPlaying(!playing)}>
                {playing ? 'Pause' : 'Play'}
              </Button>
            ) : (
              <Button
                look="secondary"
                onClick={() => {
                  setShown(0)
                  setPlaying(true)
                }}
              >
                Play again
              </Button>
            )}
            <Button
              look="secondary"
              aria-label={`Speed ${speed} times. Change speed`}
              onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
            >
              {speed}×
            </Button>
            {next && (
              <Button look="secondary" onClick={() => setShown(total)}>
                Skip to the end
              </Button>
            )}
          </div>
        }
        dock={
          asking && (
            <ApprovalCard
              key={pending.key}
              name={pending.name}
              args={pending.args}
              warnings={pending.warnings}
              busy
              recorded={`${reply ? 'Approved' : 'Denied'} by ${recording.approved_by} when this was recorded.`}
            />
          )
        }
      />
    </div>
  )
}
