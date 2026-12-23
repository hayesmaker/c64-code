import { useCallback, useEffect, useRef, useState } from 'react'
import { Builder } from '@/asm/client'
import type { BuildRequest, BuildResult } from '@/asm/build'
import type { Project } from '@/project/project'

/** Quiet time after typing before the project is assembled. */
const DELAY = 200

/** Milliseconds for the project's other programs at a time, so typing isn't held up. */
const OTHERS = 1000

/** Assembles something else than the project as it is, to see how it goes. */
export async function buildAside(request: BuildRequest): Promise<BuildResult> {
  const builder = new Builder()
  try {
    return await builder.build(request)
  } finally {
    builder.dispose()
  }
}

/** Assembles the project shortly after every change. */
export function useBuild(project: Project) {
  const builder = useRef<Builder | null>(null)
  const [result, setResult] = useState<BuildResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { files, main, options } = project

  useEffect(() => {
    const b = new Builder()
    builder.current = b
    return () => {
      builder.current = null
      b.dispose()
    }
  }, [])

  const build = useCallback(async () => {
    try {
      const r = await builder.current?.build({
        files,
        main,
        options,
        others: OTHERS,
      })
      if (!r || !builder.current) return null
      setResult(r)
      setError(null)
      return r
    } catch (e) {
      setError((e as Error).message)
      return null
    }
  }, [files, main, options])

  useEffect(() => {
    const timer = setTimeout(() => void build(), DELAY)
    return () => clearTimeout(timer)
  }, [build])

  // Go on with those there was no time for.
  useEffect(() => {
    if (result?.others?.left) void build()
  }, [result, build])

  return { result, error, build }
}
