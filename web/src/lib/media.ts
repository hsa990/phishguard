import { useMemo, useSyncExternalStore } from 'react'

export function useMedia(query: string): boolean {
  const list = useMemo(() => matchMedia(query), [query])
  return useSyncExternalStore(
    (l) => {
      list.addEventListener('change', l)
      return () => list.removeEventListener('change', l)
    },
    () => list.matches,
  )
}
