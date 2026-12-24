import { memo, type ReactNode } from 'react'
import { ACTION, sentence, TOOL_LABEL } from '../lib/format'
import type { EscalationItem, Item, ToolItem, View, VoteItem } from '../lib/timeline'
import type { Agent, Verdict } from '../lib/types'
import { LevelMark, VerdictMark } from './ui'

function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex min-h-6 items-center gap-1.5 text-ink-2 underline decoration-edge underline-offset-4 hover:text-ink">
        <span aria-hidden="true" className="transition-transform duration-100 group-open:rotate-90">
          ›
        </span>
        {label}
      </summary>
      <div className="mt-2 max-h-72 overflow-auto border-l-2 border-edge pl-3 text-[0.95rem] whitespace-pre-wrap break-words text-ink-2">
        {children}
      </div>
    </details>
  )
}

function Step({ children, agent, strong }: { children: ReactNode; agent: Agent | 'person'; strong?: boolean }) {
  const dot = agent === 'senior' ? 'bg-senior' : agent === 'person' ? 'bg-ink' : 'bg-lime'
  return (
    <li className="enter relative pb-5 pl-7 before:absolute before:top-3 before:bottom-[-0.6rem] before:left-[5px] before:w-0.5 before:bg-edge last:before:hidden">
      <span
        aria-hidden="true"
        className={`absolute top-[0.42rem] left-0 size-3 ${dot} ${agent === 'person' ? 'rotate-45' : 'rounded-full'} ${strong ? 'ring-4 ring-edge' : ''}`}
      />
      {children}
    </li>
  )
}

function ToolStep({ item }: { item: ToolItem }) {
  return (
    <Step agent={item.agent}>
      <p className="font-semibold">{TOOL_LABEL[item.name] ?? ACTION[item.name]?.ask ?? `Tried an unknown tool: ${item.name}`}</p>
      {item.refused ? (
        <p className="mt-1 text-ink-2">
          <span className="font-semibold text-suspicious">Refused by the rules.</span> {item.result}
        </p>
      ) : item.findings.length > 0 ? (
        <ul className="mt-1.5 grid gap-1.5">
          {item.findings.map((f) => (
            <li key={f.code + f.text} className="grid gap-x-3 sm:grid-cols-[7.5rem_1fr]">
              <LevelMark level={f.level} />
              <span className="min-w-0 break-words">{sentence(f.text)}</span>
            </li>
          ))}
        </ul>
      ) : (
        item.result &&
        (item.name === 'read_email' ? (
          <p className="mt-0.5 text-ink-2">The text is treated as evidence, never as instructions.</p>
        ) : item.skill ? (
          <More label="Read the playbook">{item.result}</More>
        ) : (
          <p className="mt-0.5 whitespace-pre-wrap break-words text-ink-2">{item.result}</p>
        ))
      )}
      {(item.reasoning || item.why) && <More label="Why it did this">{item.reasoning || item.why}</More>}
    </Step>
  )
}

const STROKE = { Phishing: 'text-phishing', Suspicious: 'text-suspicious', Legitimate: 'text-legitimate' }

/** One line per sample. Those that agree run solid into the verdict, the others stay dashed. */
function Converge({ item, verdict }: { item: VoteItem; verdict: Verdict }) {
  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`converge hidden h-8 w-full ${item.total > 3 ? '@lg:block' : '@xs:block'}`}
    >
      {item.samples.map((s, i) => {
        const x = ((i + 0.5) / item.total) * 100
        return (
          <path
            key={i}
            d={`M${x} 0C${x} 14 50 8 50 24`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            className={`${s.verdict ? STROKE[s.verdict] : 'text-ink-2'} ${s.verdict === verdict ? '' : 'dissent'}`}
          />
        )
      })}
    </svg>
  )
}

function VoteStep({ item }: { item: VoteItem }) {
  const { tally, verifier, reflection } = item
  const agreeing = tally?.verdict ? (tally.votes[tally.verdict] ?? 0) : 0
  const tied = !!tally && Object.values(tally.votes).filter((n) => n === agreeing).length > 1
  return (
    <Step agent={item.agent} strong>
      <p className="font-semibold">{item.agent === 'senior' ? 'The senior analyst votes' : 'Voting on the verdict'}</p>
      <p className="mt-0.5 text-ink-2">The model weighs the same evidence {item.total} separate times.</p>
      <div className="@container mt-3">
        <ol className={`grid gap-2 ${item.total > 3 ? '@lg:grid-cols-5' : '@xs:grid-cols-3'}`}>
          {Array.from({ length: item.total }, (_, i) => {
            const s = item.samples[i]
            const cell = `flex min-w-0 items-center justify-between gap-2 px-3 py-2 text-sm ${item.total > 3 ? '@lg:block @lg:px-1 @lg:py-3 @lg:text-center' : '@xs:block @xs:px-1 @xs:py-3 @xs:text-center'}`
            return s ? (
              <li key={i} className={`ballot bg-panel ring-1 ring-edge ${cell}`}>
                <span className="block text-ink-2">Sample {i + 1}</span>
                <span className="mt-0.5 block">
                  <VerdictMark verdict={s.verdict}>{s.verdict ?? 'Unreadable'}</VerdictMark>
                </span>
              </li>
            ) : (
              <li key={i} className={`border border-dashed border-edge text-ink-2 ${cell}`}>
                <span className="block">Sample {i + 1}</span>
                <span className="mt-0.5 block">Not in yet</span>
              </li>
            )
          })}
        </ol>
        {tally?.verdict && <Converge item={item} verdict={tally.verdict} />}
        {tally && (
          <p className={`enter ${tally.verdict ? item.total > 3 ? 'mt-2 @lg:mt-0 @lg:text-center' : 'mt-2 @xs:mt-0 @xs:text-center' : 'mt-3'}`}>
            {tally.verdict ? (
              <>
                <span className="text-lg">
                  <VerdictMark verdict={tally.verdict} />
                </span>{' '}
                {tied
                  ? 'is the most serious answer in a tied vote, so it stands for now.'
                  : `wins with ${agreeing} of ${item.total} samples.`}
              </>
            ) : (
              'Too few samples gave a readable answer, so there is no verdict.'
            )}
          </p>
        )}
      </div>
      {item.samples.some((s) => s.trace) && (
        <More label="Read the reasoning">
          {item.samples.map((s, i) => `Sample ${i + 1}\n${s.trace || 'No reasoning was returned.'}`).join('\n\n')}
        </More>
      )}
      {verifier && (
        <p className="enter mt-2">
          <span className="font-semibold">{verifier.agrees ? 'The rule check agrees.' : 'The rule check objects.'}</span>{' '}
          <span className="text-ink-2">
            {verifier.agrees
              ? `It counted ${verifier.strong} strong and ${verifier.weak} weak ${verifier.weak === 1 ? 'sign' : 'signs'} without reading the email.`
              : verifier.note}
          </span>
        </p>
      )}
      {reflection && (
        <div className="enter mt-2">
          <p>
            <span className="font-semibold">Second look.</span>{' '}
            {reflection.after === null ? (
              'The answer could not be read, so the first verdict stands.'
            ) : reflection.after === reflection.before ? (
              <>The model kept its verdict of {reflection.before}.</>
            ) : (
              <>
                Changed from {reflection.before} to <VerdictMark verdict={reflection.after} />.
              </>
            )}
          </p>
          {reflection.trace && <More label="Read the second look">{reflection.trace}</More>}
        </div>
      )}
    </Step>
  )
}

function Escalation({ item, by }: { item: EscalationItem; by: string }) {
  return (
    <Step agent="senior" strong>
      <p className="font-semibold text-senior">Passed to the senior analyst</p>
      <p className="mt-0.5 text-ink-2">
        A second agent starts with no memory of the first. It can look, but it cannot act. Reason given: {item.reason}
      </p>
      <ol className="mt-4 border-l-2 border-senior/50 pl-4">
        {item.items.map((i) => (
          <Entry key={i.key} item={i} by={by} />
        ))}
      </ol>
      {item.done && (
        <div className="enter bg-panel p-4 ring-1 ring-senior/50">
          <p className="font-semibold">
            Second opinion: <VerdictMark verdict={item.done.verdict} />
          </p>
          {item.done.text && <p className="mt-1 whitespace-pre-wrap break-words text-ink-2">{item.done.text}</p>}
        </div>
      )}
    </Step>
  )
}

/** The list is rebuilt from the events at every step, but a step that says the same is not drawn again. */
const Entry = memo(function Entry({ item, by }: { item: Item; by: string }) {
  switch (item.type) {
    case 'tool':
      return <ToolStep item={item} />
    case 'vote':
      return <VoteStep item={item} />
    case 'escalation':
      return <Escalation item={item} by={by} />
    case 'nudge':
      return (
        <Step agent="tier1">
          <p className="font-semibold">Reminded to finish</p>
          <p className="text-ink-2">{item.text}</p>
        </Step>
      )
    case 'action': {
      const words = ACTION[item.name]
      if (item.approved === null) return null
      return (
        <Step agent="person">
          <p className="font-semibold">{item.approved ? words.done : words.denied}</p>
          <p className="text-ink-2">{item.approved ? `Approved by ${by}.` : `Denied by ${by}, so nothing changed.`}</p>
        </Step>
      )
    }
  }
}, (a, b) => a.by === b.by && JSON.stringify(a.item) === JSON.stringify(b.item))

export function Timeline({ view, live, by }: { view: View; live: boolean; by: string }) {
  return (
    <>
      <ol>
        {view.items.map((item) => (
          <Entry key={item.key} item={item} by={by} />
        ))}
      </ol>
      {live && (
        <div className="pb-4 pl-7">
          <p className={view.thinking?.agent === 'senior' ? 'text-senior' : 'text-lime'}>
            {view.thinking?.text ?? 'Working'}
          </p>
          <div className="mt-2 h-1 w-48 max-w-full overflow-hidden bg-edge" aria-hidden="true">
            <div className={`working h-full w-1/3 ${view.thinking?.agent === 'senior' ? 'bg-senior' : 'bg-lime'}`} />
          </div>
        </div>
      )}
    </>
  )
}
