import type { View } from '../lib/timeline'
import { stages } from '../lib/timeline'

const SAY = { todo: 'not reached', now: 'in progress', done: 'done', skipped: '', stopped: 'stopped before it was complete' }

/** Shows how far the investigation has come. Shape and words carry the state, colour only repeats it. */
export function Track({ view, live }: { view: View; live: boolean }) {
  const list = stages(view)
  const now = list.find((s) => s.state === 'now')
  return (
    <div className="@container border-b border-line bg-desk-2 px-5 py-3 sm:px-7">
      <ol className="grid grid-cols-6 gap-1.5" aria-label="Stages of the investigation">
        {list.map((s) => (
          <li key={s.title} className={s.state === 'todo' || s.state === 'skipped' ? 'text-chalk-2' : ''}>
            <span aria-hidden="true" className="flex h-2 items-center overflow-hidden">
              {s.state === 'done' && <span className="enter h-2 w-full bg-signal forced-colors:bg-[Highlight]" />}
              {(s.state === 'now' || s.state === 'stopped') && (
                <span className="h-2 w-full overflow-hidden border border-signal">
                  <span className={`block h-full bg-signal forced-colors:bg-[Highlight] ${live && s.state === 'now' ? 'working half-when-still w-1/3' : 'w-1/2'}`} />
                </span>
              )}
              {s.state === 'todo' && <span className="h-2 w-full border border-night-3" />}
              {s.state === 'skipped' && <span className="w-full border-t-2 border-dashed border-night-3" />}
            </span>
            <span className="sr-only @lg:not-sr-only @lg:mt-1.5 @lg:block @lg:text-sm @lg:leading-tight @lg:font-semibold">{s.title}</span>
            <span className="sr-only">{SAY[s.state]}</span>
            <span className="sr-only @lg:not-sr-only @lg:block @lg:text-sm @lg:leading-tight @lg:text-chalk-2 @lg:tabular-nums">{s.note}</span>
          </li>
        ))}
      </ol>
      <p aria-hidden="true" className="mt-1.5 text-sm text-chalk-2 @lg:hidden">
        {now ? `${now.title}${now.note ? `, ${now.note.toLowerCase()}` : ''}` : view.finished ? (view.finished.outcome === 'decided' ? 'All stages finished' : 'Ended early') : view.items.length ? 'Between stages' : 'Not started'}
      </p>
    </div>
  )
}
