import { crc32 } from '@/platform/zip'
import { baseName, importedNames, isText } from '@/project/project'
import { isCurrent, merge, run, unique, where } from './build-list'
import type { Done } from './build-list'
import type { AssembleResult } from './types'
import type { BuildOptions } from '@/project/build-options'
import type { ProjectFile } from '@/project/project'

export interface Others {
  /** Those looked at: whether each is right, and a checksum of what it makes. */
  programs: Array<{ path: string; ok: boolean; crc: number }>
  /** How many there wasn't time for. Asking again carries on. */
  left: number
}

interface Request {
  main: string
  files: Array<ProjectFile>
  readFile: (path: string) => Uint8Array | undefined
  options: BuildOptions
  /** Milliseconds to spend; at least one gets done. */
  time: number
}

/** Problems to list of each. One for another assembler would have hundreds. */
const MOST = 10

/** Something that says where in memory its code goes. */
const PLACED =
  /^\s*(?:\*\s*=|\.pc\s*=|:?BasicUpstart2?\b|\.segmentdef\b|\.file\b)/m
/** What puts a program on a disk and so on: only of use in its build list. */
const TARGET = /^\/\/ C64-Code target: /

/**
 * The programs in a project apart from the main one: source files that nothing
 * imports, and that say where their code goes. One that doesn't is a part that
 * isn't used at the moment, and could be full of names it doesn't have.
 */
export function findPrograms(files: Array<ProjectFile>, main: string) {
  const texts = files.filter(isText)
  const imported = importedNames(texts)
  return texts
    .filter(
      (f) =>
        f.path !== main &&
        !TARGET.test(f.text) &&
        /\.(asm|s|a)$/i.test(f.path) &&
        !imported.has(baseName(f.path)) &&
        PLACED.test(f.text.replace(/\/\*[^]*?\*\//g, '')),
    )
    .map((f) => f.path)
}

/** Checks them all, assembling only what a change affects. */
export class OtherPrograms {
  private known = new Map<string, Done>()

  /** What to add to the main program's result. */
  check(
    { main, files, readFile, options, time }: Request,
    result: AssembleResult,
  ): Pick<AssembleResult, 'diagnostics' | 'definitions' | 'references'> & {
    others: Others
  } {
    const kept = new Map<string, Done>()
    const others: Others = { programs: [], left: 0 }
    const all = [result]
    const diagnostics = [...result.diagnostics]
    const until = performance.now() + time
    let fresh = 0
    for (const path of findPrograms(files, main)) {
      const key = JSON.stringify([path, options])
      const before = this.known.get(key)
      let done = before && isCurrent(before, readFile) ? before : undefined
      if (!done) {
        if (fresh > 0 && performance.now() > until) {
          others.left++
          continue
        }
        fresh++
        done = run({ source: path, options }, readFile)
      }
      kept.set(key, done)
      all.push(done.result)
      others.programs.push({
        path,
        ok: done.result.ok,
        crc: done.outputs.reduce((sum, f) => (sum ^ crc32(f.bytes)) >>> 0, 0),
      })
      // Without a file it needs, most of the rest is about what's in that.
      const missing = done.result.diagnostics.filter((d) => d.missing)
      const problems = missing.length ? missing : done.result.diagnostics
      diagnostics.push(
        ...problems.slice(0, MOST).map((d) => ({ ...d, program: path })),
      )
    }
    this.known = kept
    const { definitions, references } = merge(all)
    return {
      diagnostics: unique(diagnostics, (d) => `${where(d)} ${d.message}`),
      definitions,
      references,
      others,
    }
  }
}
