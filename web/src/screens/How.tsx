import type { ReactNode } from 'react'

/** The steps really do run in this order, so they are numbered. */
const STEPS: { title: string; module?: string; by: 'code' | 'model' | 'person'; text: ReactNode }[] = [
  {
    title: 'Sort the inbox',
    module: 'Planning, module 6',
    by: 'code',
    text: 'Fixed checks score every email and put the riskiest first. If time runs out, the dangerous ones were already seen.',
  },
  {
    title: 'Gather evidence',
    module: 'Reason and act loop, module 6',
    by: 'model',
    text: 'The agent picks one tool at a time. The tools check the sender, the links and who the sender claims to be. They are ordinary code, so they give the same answer every time.',
  },
  {
    title: 'Open a playbook',
    module: 'Skills, module 5',
    by: 'model',
    text: 'If the email looks like CEO fraud or password theft, the agent opens the matching playbook. It only reads the one it needs.',
  },
  {
    title: 'Remember earlier cases',
    module: 'Memory, module 4',
    by: 'code',
    text: 'Decided cases are stored and compared by shared words. A similar case is evidence, never proof.',
  },
  {
    title: 'Vote, check, look again',
    module: 'Reasoning, module 3',
    by: 'model',
    text: 'The model weighs the evidence three separate times and the most common verdict wins. A rule check that never reads the email can object. Then the model gets one second look.',
  },
  {
    title: 'Ask a senior analyst',
    module: 'Multi-agent, module 6',
    by: 'model',
    text: 'If the votes split or the rule check still objects, a second agent starts fresh with five votes. It can look but has no tools that change anything.',
  },
  {
    title: 'Get your approval',
    by: 'person',
    text: 'The agent stops before every action and shows exactly what it wants to do. The server refuses anything you did not approve.',
  },
]

const BY = {
  code: { label: 'Fixed code', className: 'border-ink-2 bg-paper' },
  model: { label: 'The model', className: 'border-postal bg-[#dde7f7]' },
  person: { label: 'You', className: 'border-ink bg-ink text-white' },
}

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-8 gap-y-1 border-t border-line py-4 md:grid-cols-[16rem_1fr]">
      <h3 className="font-semibold">{title}</h3>
      <p className="max-w-[70ch]">{children}</p>
    </div>
  )
}

export function How() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-bold sm:text-4xl">How PhishGuard reaches a verdict</h1>
      <p className="mt-2 max-w-[65ch] text-ink-2">
        Fixed code gathers the facts, a language model weighs them, and a person decides what happens. Built on the TinyAgent
        framework for CPIS 490, Agentic AI.
      </p>

      <ol className="mt-9">
        {STEPS.map((s, i) => (
          <li
            key={s.title}
            className="relative grid grid-cols-[3rem_1fr] gap-x-4 pb-8 before:absolute before:top-12 before:bottom-0 before:left-[1.45rem] before:w-0.5 before:bg-ink-2/40 last:pb-0 last:before:hidden sm:gap-x-6"
          >
            <span
              className={`grid size-12 place-items-center border-2 text-xl font-bold ${BY[s.by].className} ${s.by === 'person' ? '' : 'rounded-full'}`}
            >
              {i + 1}
            </span>
            <div className="grid gap-x-8 md:grid-cols-[1fr_15rem]">
              <div>
                <h2 className="text-xl font-bold">{s.title}</h2>
                <p className="mt-1 max-w-[62ch]">{s.text}</p>
              </div>
              <p className="mt-1 text-ink-2 md:text-right">
                <span className="font-semibold text-ink">{BY[s.by].label}</span>
                {s.module && <span className="block">{s.module}</span>}
              </p>
            </div>
          </li>
        ))}
      </ol>

      <h2 className="mt-14 mb-3 text-2xl font-bold">What keeps it honest</h2>
      <Row title="An email cannot give orders">
        Email text is fenced off and labelled as evidence every time the model sees it. The rule check never sees it at all.
        Sample 010 is an email that tries to take over the agent.
      </Row>
      <Row title="A failure is never a verdict">
        If the model cannot be reached, the run pauses and says so. If too few votes can be read, the email is left for a
        person.
      </Row>
      <Row title="Approval is enforced on the server">
        A waiting action is signed by the server. If anything in it is changed in the browser, it is refused.
      </Row>
      <Row title="Every action is simulated">
        Quarantine, tickets, drafts and blocks are records in this browser. No email is ever sent.
      </Row>

      <h2 className="mt-14 mb-3 text-2xl font-bold">What it cannot do</h2>
      <Row title="It can be wrong">
        A small model makes mistakes, and the fixed checks only know the patterns they were given. That is why a person has the
        last word.
      </Row>
      <Row title="It trusts what the email claims">
        The sender address is read from the email. It is not proven unless the receiving mail server recorded a failed check.
      </Row>
      <Row title="It is different from the command-line version">
        The original works through a whole inbox in one run and shortens its memory between emails. Online, each run handles one
        email and keeps all of its steps, so it does not need to.
      </Row>
    </div>
  )
}
