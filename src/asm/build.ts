import { assemble } from './assembler'
import { basicUpstart, withLoadAddress } from './segments'
import { isText } from '@/project/project'
import type { AssembleResult } from './types'
import type { ProjectFile } from '@/project/project'

export interface BuildRequest {
  main: string
  files: Array<ProjectFile>
}

export interface BuildResult extends AssembleResult {
  /** The program to run and save; may come from .file rather than the source. */
  program: { name: string; bytes: Uint8Array } | null
  ms: number
}

/** Assemble a project's files. */
export function buildProject({ main, files }: BuildRequest): BuildResult {
  const started = performance.now()
  const encoder = new TextEncoder()
  const byPath = new Map(files.map((f) => [f.path, f]))
  const read = new Map<string, Uint8Array>()
  const result = assemble({
    main,
    readFile: (path) => {
      const known = read.get(path)
      if (known) return known
      const file = byPath.get(path)
      if (!file) return undefined
      const bytes = isText(file) ? encoder.encode(file.text) : file.bytes
      read.set(path, bytes)
      return bytes
    },
  })
  const prgFile = result.files.find((f) => /\.prg$/i.test(f.name))
  const name = main.replace(/^.*\//, '').replace(/\.[^.]*$/, '')
  const program = result.prg
    ? { name: `${name}.prg`, bytes: result.prg }
    : prgFile
      ? { name: prgFile.name.replace(/^.*\//, ''), bytes: prgFile.bytes }
      : null
  return { ...result, program, ms: performance.now() - started }
}

/**
 * A PRG that RUN can start. One that loads above BASIC's start gets a
 * `10 SYS` line in front, pointing at its first byte.
 */
export function runnable(prg: Uint8Array): {
  prg: Uint8Array
  /** Where the added SYS goes, if one was needed. */
  sys?: number
} {
  const start = prg[0] | (prg[1] << 8)
  const line = basicUpstart(start)
  const from = 0x0801
  if (start < from + line.length) return { prg }
  const memory = new Uint8Array(start - from + prg.length - 2)
  memory.set(line)
  memory.set(prg.subarray(2), start - from)
  return { prg: withLoadAddress(from, memory), sys: start }
}
