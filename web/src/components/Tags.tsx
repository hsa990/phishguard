const GITHUB =
  'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z'
const LINKEDIN =
  'M2.7.9a1.9 1.9 0 1 1 0 3.800 1.900 1.900 0 0 1 0-3.800zM1.100 6h3.200v9.200H1.100zM6.300 6h3.050v1.300C9.900 6.400 10.900 5.800 12.200 5.800c2.500 0 3.500 1.550 3.500 4.100v5.300h-3.200v-4.800c0-1.250-.4-1.950-1.400-1.950-1.100 0-1.600.8-1.600 2.050v4.700H6.300z'

const TAGS = [
  { site: 'GitHub', account: 'hsa990', href: 'https://github.com/hsa990', icon: GITHUB },
  { site: 'LinkedIn', account: 'hishamalbaiti', href: 'https://www.linkedin.com/in/hishamalbaiti', icon: LINKEDIN },
]

/** Who made this, as two paper tags. Like every link in the app, each shows where it leads: it rolls over to the account. */
export function Tags() {
  return (
    <ul className="flex gap-1 min-[360px]:gap-0 tags:gap-2.5">
      {TAGS.map(({ site, account, href, icon }) => {
        const mark = (
          <svg viewBox="0 0 16 16" className="size-[1.1rem] shrink-0" fill="currentColor">
            <path d={icon} />
          </svg>
        )
        return (
          <li key={site}>
            <a href={href} target="_blank" rel="me noreferrer" aria-label={`Hisham Albaiti on ${site} (opens in a new tab)`} className="tag">
              <span aria-hidden="true" className="tag-block">
                <span className="tag-side">
                  {mark}
                  <span className="hidden tags:inline">{site}</span>
                </span>
                <span className="tag-side">
                  <span className="tags:hidden">{mark}</span>
                  <span className="hidden font-mono text-[0.84rem] tracking-tight tags:inline">{account}</span>
                </span>
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
