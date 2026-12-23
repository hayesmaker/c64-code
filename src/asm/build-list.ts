import { assemble, joinPath } from './assembler'
import { parseBuildOptions } from '@/project/build-options'
import type { BuildOptions } from '@/project/build-options'
import type {
  AsmSymbol,
  AssembleResult,
  Definition,
  Diagnostic,
  OutputFile,
} from './types'

/**
 * A build list: a text file for programs made in several goes, such as a game
 * on a cartridge. Each line is a source file (or several: * and ? stand for
 * any characters) and options, as on KickAssembler's command line. What a line
 * makes can be used by the lines after it. The last line makes what's run.
 */
export const isBuildList = (path: string) => /\.build$/i.test(path)

interface Request {
  main: string
  /** Every file in the project. */
  paths: Array<string>
  readFile: (path: string) => Uint8Array | undefined
  /** Added to every line. */
  options: BuildOptions
}

export interface Step {
  source: string
  options: BuildOptions
}

export interface Done {
  /** Every file it looked for, and what it found. */
  reads: Map<string, Uint8Array | undefined>
  result: AssembleResult
  outputs: Array<OutputFile>
}

/** The results of the last time, for steps whose files are still the same. */
export class BuildListCache {
  steps = new Map<string, Done>()
}

type Result = AssembleResult & {
  program: OutputFile | null
  made: Array<string>
}

export function runBuildList(request: Request, cache: BuildListCache): Result {
  const { main, readFile } = request
  const { steps, diagnostics } = parseBuildList(request)
  const made = new Map<string, Uint8Array>()
  const read = (path: string) => made.get(path) ?? readFile(path)
  const results: Array<AssembleResult> = []
  const kept = new Map<string, Done>()
  let last: { step: Step; done: Done } | undefined
  let failed = diagnostics.length > 0
  for (const step of steps) {
    const key = JSON.stringify([step.source, step.options])
    const before = cache.steps.get(key)
    if (failed) {
      // Not worth trying: but what's known of its names is still useful.
      if (before) {
        kept.set(key, before)
        results.push({ ...before.result, diagnostics: [], output: [] })
      }
      continue
    }
    const done = before && isCurrent(before, read) ? before : run(step, read)
    kept.set(key, done)
    results.push(done.result)
    diagnostics.push(...done.result.diagnostics)
    if (!done.result.ok) failed = true
    for (const f of done.outputs) made.set(f.name, f.bytes)
    last = { step, done }
  }
  cache.steps = kept
  const program =
    !failed && last ? programOf(last.step.source, last.done.result) : null
  if (!failed && !steps.length)
    diagnostics.push({
      severity: 'error',
      message:
        'This build list is empty. Each line is a source file and its options, such as: game.asm -odir build',
      file: main,
      line: 1,
      col: 1,
      endCol: 2,
    })
  return {
    ...merge(results),
    ok: !failed && steps.length > 0,
    diagnostics: unique(diagnostics, (d) => `${where(d)} ${d.message}`),
    prg: null,
    files: failed || !last ? [] : last.done.result.files,
    blocks: last?.done.result.blocks ?? [],
    program,
    made: [...made.keys()],
  }
}

/** What to save of a program's results: a cartridge or so, if there is one. */
export function programOf(
  main: string,
  result: Pick<AssembleResult, 'files' | 'prg'>,
): OutputFile | null {
  const file = (type: RegExp) => {
    const f = result.files.find((x) => type.test(x.name))
    return f && { name: f.name.replace(/^.*\//, ''), bytes: f.bytes }
  }
  return (
    file(/\.crt$/i) ??
    file(/\.(d64|d81|tap)$/i) ??
    (result.prg
      ? { name: `${stem(main)}.prg`, bytes: result.prg }
      : (file(/\.prg$/i) ?? null))
  )
}

const stem = (path: string) => path.replace(/^.*\//, '').replace(/\.[^.]*$/, '')

export function run(step: Step, read: Request['readFile']): Done {
  const reads: Done['reads'] = new Map()
  const { source, options } = step
  const result = assemble({
    ...options,
    main: source,
    readFile: (path) => {
      const bytes = read(path)
      reads.set(path, bytes)
      return bytes
    },
  })
  const outputs = [...result.files]
  const name = `${stem(source)}.prg`
  if (result.prg && !outputs.some((f) => f.name === name))
    outputs.push({ name, bytes: result.prg })
  if (result.ok && options.symbolFile)
    outputs.push({
      name: `${stem(source)}.sym`,
      bytes: new TextEncoder().encode(symbolFile(result.symbols)),
    })
  // As in KickAssembler, next to the source file unless told otherwise.
  const folder = options.outDir ?? source.replace(/[^/]*$/, '')
  return {
    reads,
    result,
    outputs: outputs.map((f) => ({
      ...f,
      name: joinPath(folder, f.name) ?? f.name,
    })),
  }
}

export function isCurrent(done: Done, read: Request['readFile']): boolean {
  for (const [path, was] of done.reads) {
    const now = read(path)
    if (was === now) continue
    if (!was || !now || was.length !== now.length) return false
    for (let i = 0; i < was.length; i++) if (was[i] !== now[i]) return false
  }
  return true
}

/** A line of a build list, for the programs it stands for. */
export interface ListLine {
  /** The source file from the top of the project, perhaps with * and ?. */
  pattern: string
  many: boolean
  options: BuildOptions
}

export function parseBuildList({ main, paths, readFile, options }: Request): {
  steps: Array<Step>
  lines: Array<ListLine>
  diagnostics: Array<Diagnostic>
} {
  const steps: Array<Step> = []
  const read: Array<ListLine> = []
  const diagnostics: Array<Diagnostic> = []
  const lines = new TextDecoder().decode(readFile(main)).split(/\r?\n/)
  lines.forEach((text, i) => {
    const content = text.replace(/(^|\s)(\/\/|#).*$/, '').trim()
    if (!content) return
    const line = i + 1
    const endCol = text.length + 1
    const wrong = (message: string) =>
      diagnostics.push({
        severity: 'error',
        message,
        file: main,
        line,
        col: text.search(/\S/) + 1,
        endCol,
      })
    const [first = '', rest = ''] =
      /^("[^"]*"|[^\s"]+)(.*)$/s.exec(content)?.slice(1) ?? []
    const named = first.replace(/"/g, '')
    if (!named || named.startsWith('-')) {
      wrong('A line starts with the source file to assemble')
      return
    }
    const own = parseBuildOptions(rest)
    if (own.error) {
      wrong(own.error)
      return
    }
    const pattern = joinPath('', named) ?? named
    const many = /[*?]/.test(pattern)
    const sources = many
      ? paths.filter((p) => matcher(pattern).test(p)).sort()
      : paths.filter((p) => p === pattern)
    if (!sources.length) {
      wrong(
        `There’s no file ${named} in this project. Files are named from its top folder`,
      )
      return
    }
    if (sources.some(isBuildList)) {
      wrong('A build list can’t use another one')
      return
    }
    const all = {
      ...own.options,
      defines: [...options.defines, ...own.options.defines],
      libDirs: [...own.options.libDirs, ...options.libDirs],
      vars: { ...options.vars, ...own.options.vars },
    }
    read.push({ pattern, many, options: all })
    for (const source of sources) steps.push({ source, options: all })
  })
  return { steps, lines: read, diagnostics }
}

/** `*` and `?` as in a shell: they stay within a folder. */
function matcher(pattern: string): RegExp {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
  return new RegExp(`^${source}$`)
}

export const where = (p: { file: string; line: number; col: number }) =>
  `${p.file}:${p.line}:${p.col}`

export function unique<T>(items: Array<T>, key: (item: T) => string): Array<T> {
  const seen = new Set<string>()
  return items.filter((item) => {
    const k = key(item)
    return !seen.has(k) && seen.add(k)
  })
}

/** Several programs' names as one; what they both import counts once. */
export function merge(results: Array<AssembleResult>): AssembleResult {
  const definitions: Array<Definition> = []
  const known = new Map<string, number>()
  const references = results.flatMap((r) => {
    const to = r.definitions.map((d) => {
      const key = `${where(d)} ${d.name}`
      let i = known.get(key)
      if (i === undefined) {
        known.set(key, (i = definitions.length))
        definitions.push(d)
      }
      return i
    })
    return r.references.map((ref) => ({ ...ref, to: to[ref.to] }))
  })
  return {
    ok: true,
    diagnostics: [],
    prg: null,
    files: [],
    blocks: [],
    symbols: unique(
      results.flatMap((r) => r.symbols),
      (s) => `${s.name} ${s.value}`,
    ),
    definitions,
    references: unique(references, (r) => `${where(r)} ${r.to}`),
    lines: results.flatMap((r) => r.lines),
    breakpoints: [...new Set(results.flatMap((r) => r.breakpoints))],
    output: results.flatMap((r) => r.output),
    passes: Math.max(0, ...results.map((r) => r.passes)),
  }
}

/** The labels as source, like the .sym file of KickAssembler's -symbolfile. */
export function symbolFile(symbols: Array<AsmSymbol>): string {
  interface Scope {
    value?: number
    inside: Map<string, Scope>
  }
  const top: Scope = { inside: new Map() }
  for (const s of symbols) {
    // Those in loops have no name that source could use.
    if (s.kind !== 'label' || !/^[\w.]+$/.test(s.name)) continue
    let scope = top
    for (const part of s.name.split('.')) {
      let next = scope.inside.get(part)
      if (!next) scope.inside.set(part, (next = { inside: new Map() }))
      scope = next
    }
    scope.value = s.value
  }
  const write = (scope: Scope, indent: string): string =>
    [...scope.inside]
      .map(([name, s]) => {
        const start =
          s.value === undefined
            ? `.namespace ${name}`
            : `.label ${name}=$${(Math.trunc(s.value) >>> 0).toString(16)}`
        const body = s.inside.size
          ? ` {\n${write(s, `${indent}  `)}${indent}}`
          : ''
        return `${indent}${start}${body}\n`
      })
      .join('')
  return write(top, '')
}
