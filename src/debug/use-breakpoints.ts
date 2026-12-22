import { useState } from 'react'
import type { Breakpoints } from './source-map'

const key = (projectId: string) => `c64-code:breakpoints:${projectId}`

/** A project's breakpoints, remembered on this device. */
export function useStoredBreakpoints(projectId: string) {
  const [breakpoints, setBreakpoints] = useState(() => load(projectId))
  return [
    breakpoints,
    (next: Breakpoints) => {
      setBreakpoints(next)
      localStorage.setItem(key(projectId), JSON.stringify(next))
    },
  ] as const
}

function load(projectId: string): Breakpoints {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(key(projectId)) ?? '{}',
    )
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(
      Object.entries(saved).filter(
        (e): e is [string, Array<number>] =>
          Array.isArray(e[1]) &&
          e[1].every((n) => Number.isInteger(n) && n > 0),
      ),
    )
  } catch {
    return {}
  }
}
