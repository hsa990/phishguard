import { useMemo, useState } from 'react'
import { Marked } from '../components/Marked'
import { Signed } from '../components/Signed'
import { type Chapter, Story } from '../components/Story'
import { GoLink, Logo } from '../components/ui'
import { buildEvidence, two } from '../lib/evidence'
import { caseName, SAMPLE } from '../lib/route'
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

const TITLE = 'text-[clamp(2.6rem,5.4vw,5rem)] leading-[0.95]!'
const TEXT = 'mt-5 max-w-[27rem] text-lg text-ink-2'

const CHAPTERS: Chapter[] = [
  {
    key: 'start',
    content: (
      <>
        <h1 className="text-[clamp(3.4rem,8.4vw,7.6rem)] leading-[0.86]! tracking-[-0.07em]!">
          Trust the <span className="block text-lime">evidence.</span>
        </h1>
        <p className="mt-5 max-w-[26rem] text-lg text-ink-2 lg:mt-7">
          An agent reads a reported email, marks the exact words that gave it away, and waits for you before it acts.
        </p>
        <div className="mt-6 flex flex-wrap gap-3 lg:mt-7">
          <GoLink href="#/recorded">Watch a real run</GoLink>
          <GoLink look="secondary" href="#/inbox">
            Open the inbox
          </GoLink>
        </div>
        <p className="mt-3 text-ink-2">No passcode needed for either.</p>
      </>
    ),
  },
  {
    key: 'sender',
    content: (
      <>
        <h2 className={`display ${TITLE}`}>That is a zero.</h2>
        <p className={TEXT}>
          <span className="font-mono text-ink">micros0ft.com</span> is not Microsoft. The checks catch the swap and point to the
          words, so you can see it too.
        </p>
      </>
    ),
  },
  {
    key: 'link',
    content: (
      <>
        <h2 className={`display ${TITLE}`}>And the link is a bare number.</h2>
        <p className={TEXT}>
          The password page sits at an IP address, not on a company's website. Links are shown as text, so nobody opens one by
          mistake.
        </p>
      </>
    ),
  },
  {
    key: 'vote',
    content: (
      <>
        <h2 className={`display ${TITLE}`}>One answer is not enough.</h2>
        <p className={TEXT}>
          The model judges the same evidence three separate times. Then a fixed rule check counts the signs without reading the
          email. In the recorded run of case 009, all three said phishing and the rules agreed.
        </p>
      </>
    ),
  },
  {
    key: 'decide',
    content: (
      <>
        <h2 className={`display ${TITLE}`}>Nothing moves until you say so.</h2>
        <p className={TEXT}>The agent proposes. A person approves or denies, and the server enforces the answer.</p>
        <div className="mt-7 flex flex-wrap gap-3">
          <GoLink href="#/recorded">Watch case 009 unfold</GoLink>
          <GoLink look="secondary" href="#/inbox">
            Open the inbox
          </GoLink>
        </div>
        <p className="mt-4 max-w-[27rem] text-ink-2">
          Only starting a live investigation needs a passcode, because it uses a shared model quota.
        </p>
      </>
    ),
  },
  {
    key: 'signed',
    content: (
      <>
        <h2 className={`display ${TITLE}`}>Every case gets signed off. So does this one.</h2>
        <p className={TEXT}>
          PhishGuard was designed and built by Hisham Albaiti as the final project for CPIS 490. All of the code is open.
        </p>
        <div className="mt-7">
          <GoLink look="secondary" href="https://github.com/hsa990/phishguard" target="_blank" rel="noreferrer">
            Read the code
          </GoLink>
        </div>
      </>
    ),
  },
]

export function Home() {
  return (
    <>
      <Story chapters={CHAPTERS} flat={<Sample />} />
      <footer className="relative border-t border-line bg-desk-2">
        <div className="mx-auto w-full max-w-[84rem] px-4 pt-7 pb-1 sm:px-8">
          <Signed />
        </div>
        <div className="mx-auto flex w-full max-w-[84rem] flex-wrap items-center gap-x-6 gap-y-2 px-4 pb-5 text-sm text-ink-2 sm:px-8">
          <Logo className="h-4 w-[1.07rem]" />
          <p className="min-w-0 flex-1 basis-60">A university demo with sample emails. Actions are simulated, and no email is ever sent.</p>
          <a
            className="ml-auto text-lime underline underline-offset-4"
            href="https://github.com/hsa990/phishguard"
            target="_blank"
            rel="noreferrer"
          >
            Source on GitHub
          </a>
        </div>
      </footer>
    </>
  )
}
