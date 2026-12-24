import { useMemo, useState } from 'react'
import { Marked } from '../components/Marked'
import { GoLink, Logo } from '../components/ui'
import { buildEvidence, two } from '../lib/evidence'
import { caseName, SAMPLE } from '../lib/route'
import { useStore } from '../lib/store'
import type { Finding, ParsedEmail } from '../lib/types'

const SUBJECT = 'Your password expires today, act now'
const DOMAIN = 'micros0ft.com'
const LINK = 'http://192.168.44.9/m365/login'

/** Two lines of sample 004 and what marks them there, so this page works before anything has loaded. */
const EXCERPT = {
  sender: `security@${DOMAIN}`,
  address: `security@${DOMAIN}`,
  domain: DOMAIN,
  reply_to: '',
  subject: SUBJECT,
  body: LINK,
  html_body: '',
  links: [],
  attachments: [],
} as unknown as ParsedEmail
export const EXCERPT_FINDINGS: Finding[] = [
  { code: 'lookalike', level: 'strong', text: '', spots: [['from', DOMAIN]] },
  { code: 'digits_in_domain', level: 'strong', text: '', spots: [['from', DOMAIN]] },
  { code: 'raw_ip', level: 'strong', text: '', spots: [['link', LINK]] },
]
const PLAIN = ['The address uses a zero in place of the letter o.', 'The password-reset link points to an IP address.']

const STEPS = [
  ['Triage', 'Review reported emails in estimated priority order.'],
  ['Investigate', 'Trace findings back to the sender, links, or message text.'],
  ['Approve', 'Review the proposed action and decide whether it goes ahead.'],
]

function Sample() {
  const [selected, setSelected] = useState(1)
  const evidence = useMemo(() => buildEvidence(EXCERPT, EXCERPT_FINDINGS), [])
  const mark = { evidence, selected, onPin: setSelected }
  return (
    <article aria-labelledby="sample-subject" className="min-w-0 border border-[#737b61] bg-panel shadow-[6px_6px_#151913,7px_7px_#515a45]">
      <p className="kicker flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
        <span>{caseName(SAMPLE)} / Sample email</span>
        <span className="text-lime">Evidence 01 and 02</span>
      </p>
      <div className="sheet px-4 py-5 shadow-none! [view-transition-name:none]! sm:px-6 sm:py-6">
        <h2 id="sample-subject" className="display text-[clamp(1.7rem,2.9vw,2.6rem)]">
          {SUBJECT}
        </h2>
        <p className="mt-4 border-b border-line pb-4 font-mono text-[1.05rem] wrap-anywhere">
          <span className="font-sans text-base">From </span>
          <Marked part="from" {...mark} />
        </p>
        <p className="mt-4">Reset your password:</p>
        <p className="mt-1 font-mono text-[1.05rem] wrap-anywhere">
          <Marked part="body" {...mark} />
        </p>
      </div>
      <p role="status" className="grid min-h-20 grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-3 px-4 py-3.5 sm:px-6">
        <span aria-hidden="true" className="grid h-8 place-items-center border border-lime font-mono text-sm text-lime">
          {two(selected)}
        </span>
        <span>
          <strong className="block leading-tight">{evidence.exhibits[selected - 1].title}</strong>
          <span className="mt-0.5 block text-ink-2">{PLAIN[selected - 1]}</span>
        </span>
      </p>
    </article>
  )
}

export function Home() {
  const hasSample = useStore((s) => Object.hasOwn(s.emails, SAMPLE))
  return (
    <>
      <section className="ruled flex flex-1 items-center">
        <div className="mx-auto grid w-full max-w-[84rem] items-center gap-x-[clamp(2rem,6vw,6.5rem)] gap-y-9 px-4 py-10 sm:px-8 lg:grid-cols-[1.04fr_1fr] lg:py-16">
          <div>
            <h1 className="text-[clamp(3.6rem,8.4vw,7.6rem)] leading-[0.86]! tracking-[-0.07em]!">
              Trust the <span className="block text-lime">evidence.</span>
            </h1>
            <p className="mt-7 max-w-[25rem] text-lg text-ink-2">
              Prioritize reported emails, inspect what triggered each flag, and review the verdict before approving any action.
            </p>
            <GoLink href={hasSample ? `#/email/${SAMPLE}` : '#/inbox'} className="mt-7">
              {hasSample ? 'Explore the sample case' : 'Open inbox'}
            </GoLink>
          </div>
          <Sample />
        </div>
      </section>
      <section aria-labelledby="workflow" className="border-t border-[#ddd9c7] bg-[#f1eee2] text-[#23261b]">
        <div className="mx-auto grid w-full max-w-[84rem] gap-y-3 px-4 py-6 sm:px-8 md:grid-cols-[1.05fr_repeat(3,1fr)]">
          <h2 id="workflow" className="display pr-6 text-[1.95rem]">
            From report to decision
          </h2>
          {STEPS.map(([title, text], i) => (
            <div key={title} className="border-l border-[#c4c0ae] py-1 pl-4 md:pr-4">
              <h3 className="font-bold">
                <span className="mr-2 font-mono text-sm text-[#4a5c28]">{two(i + 1)}</span>
                {title}
              </h3>
              <p className="mt-0.5 text-[#4d5845]">{text}</p>
            </div>
          ))}
        </div>
      </section>
      <footer className="mx-auto flex w-full max-w-[84rem] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 text-sm text-ink-2 sm:px-8">
        <Logo className="h-4 w-[1.07rem]" />
        <p>A university demo with sample emails. Actions are simulated, and no email is ever sent.</p>
        <a
          className="ml-auto text-lime underline underline-offset-4"
          href="https://github.com/hsa990/phishguard"
          target="_blank"
          rel="noreferrer"
        >
          Source on GitHub
        </a>
      </footer>
    </>
  )
}
