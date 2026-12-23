import { useState } from 'react'
import type { Watch } from './machine'

/** Memory to stop for, as typed: names can move from one build to the next. */
export interface SavedWatch {
  where: string
  when: Watch['when']
}

const key = (projectId: string) => `c64-code:watches:${projectId}`

/** A project's watches, remembered on this device. */
export function useStoredWatches(projectId: string) {
  const [watches, setWatches] = useState(() => load(projectId))
  return [
    watches,
    (next: Array<SavedWatch>) => {
      setWatches(next)
      localStorage.setItem(key(projectId), JSON.stringify(next))
    },
  ] as const
}

function load(projectId: string): Array<SavedWatch> {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(key(projectId)) ?? '[]',
    )
    if (!Array.isArray(saved)) return []
    return (saved as Array<Partial<SavedWatch> | null>).filter(
      (w): w is SavedWatch =>
        typeof w?.where === 'string' &&
        ['change', 'read', 'write'].includes(w.when ?? ''),
    )
  } catch {
    return []
  }
}
