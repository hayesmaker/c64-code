import { assemble } from './assembler'
import {
  BuildListCache,
  isBuildList,
  programOf,
  runBuildList,
} from './build-list'
import { basicUpstart, withLoadAddress } from './segments'
import { parseBuildOptions } from '@/project/build-options'
import { isText } from '@/project/project'
import type { AssembleResult, OutputFile } from './types'
import type { ProjectFile } from '@/project/project'

export interface BuildRequest {
  main: string
  files: Array<ProjectFile>
  /** As on KickAssembler's command line. */
  options?: string
}

export interface BuildResult extends AssembleResult {
  /** The program to run and save; may come from .file rather than the source. */
  program: OutputFile | null
  ms: number
  /** Files a build list made on the way; they go before the project's own. */
  made?: Array<string>
}

/** Lists assemble again only what a change affects. */
const cache = new BuildListCache()

/** Assemble a project's files, or do what its build list says. */
export function buildProject({
  main,
  files,
  options = '',
}: BuildRequest): BuildResult {
  const started = performance.now()
  const encoder = new TextEncoder()
  const byPath = new Map(files.map((f) => [f.path, f]))
  const read = new Map<string, Uint8Array>()
  const readFile = (path: string) => {
    const known = read.get(path)
    if (known) return known
    const file = byPath.get(path)
    if (!file) return undefined
    const bytes = isText(file) ? encoder.encode(file.text) : file.bytes
    read.set(path, bytes)
    return bytes
  }
  const settings = parseBuildOptions(options).options
  if (isBuildList(main)) {
    const paths = files.map((f) => f.path)
    const list = runBuildList(
      { main, paths, readFile, options: settings },
      cache,
    )
    return { ...list, ms: performance.now() - started }
  }
  const result = assemble({ ...settings, main, readFile })
  return {
    ...result,
    program: programOf(main, result),
    ms: performance.now() - started,
  }
}

/** Whether this is a cartridge (.crt), rather than a PRG. */
export function isCartridge(bytes: Uint8Array): boolean {
  return [...'C64 CARTRIDGE'].every((ch, i) => bytes.at(i) === ch.charCodeAt(0))
}

/**
 * Whether a PRG can be started at all. One that covers the place of BASIC's
 * first line without having one can't: something else has to load it.
 */
export function canStart(prg: Uint8Array): boolean {
  const start = prg[0] | (prg[1] << 8)
  if (start >= 0x0801)
    return start === 0x0801 || runnable(prg).sys !== undefined
  // From below: BASIC wants a 0 at $0800, then a line that says where it ends
  const at = (address: number) => prg.at(address - start + 2)
  if (prg.length < 0x0805 - start + 2) return false
  const next = (at(0x0801) ?? 0) | ((at(0x0802) ?? 0) << 8)
  return (
    (start > 0x0800 || at(0x0800) === 0) &&
    next > 0x0805 &&
    next <= 0x0900 &&
    at(next - 1) === 0
  )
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
