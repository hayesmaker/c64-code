import { joinPath } from '@/asm/assembler'
import { opcodeHelp } from '@/asm/opcode-help'
import { MNEMONICS } from '@/asm/opcodes'
import { findFile, isText } from '@/project/project'
import type { AssembleResult, Definition, Reference } from '@/asm/types'
import type { OpcodeHelp } from '@/asm/opcode-help'
import type { Project } from '@/project/project'

/** A place in the source, counted from 1. */
export interface Place {
  file: string
  line: number
  col: number
}

export type Help =
  | { k: 'opcode'; help: OpcodeHelp; used: ReadonlySet<number> }
  | {
      k: 'name'
      definition: Definition
      comment: string
      /** What's in memory there, while the program is stopped. */
      now?: number
    }

type Files = Pick<Project, 'files'>

/**
 * Answers questions about the names in a project, from its last build that
 * got as far as running. The source may have changed since, so every answer
 * is checked against it: lines that moved are found again by name.
 */
export class CodeIndex {
  private readonly byLine = new Map<string, Array<Reference>>()
  private readonly byName = new Map<string, Array<Definition>>()

  constructor(
    readonly result: Pick<
      AssembleResult,
      'definitions' | 'references' | 'lines'
    >,
  ) {
    const add = <T>(map: Map<string, Array<T>>, key: string, item: T) => {
      const list = map.get(key)
      if (list) list.push(item)
      else map.set(key, [item])
    }
    result.definitions.forEach((d, to) => {
      // A definition is the first of its own uses.
      add(this.byLine, `${d.file}:${d.line}`, { ...d, to })
      add(this.byName, d.name, d)
    })
    for (const r of result.references)
      add(this.byLine, `${r.file}:${r.line}`, r)
  }

  /** What the name at a place refers to. */
  definition(project: Files, at: Place): Definition | undefined {
    const text = lineOf(project, at)
    const word = wordAt(text, at.col)
    if (!word) return undefined
    const { definitions } = this.result
    for (const r of this.byLine.get(`${at.file}:${at.line}`) ?? []) {
      const d = definitions[r.to]
      if (at.col < r.col || at.col > r.endCol) continue
      if (text.slice(r.col - 1, r.endCol - 1).includes(d.name))
        return settle(project, d)
    }
    if (word.startsWith('!')) return undefined
    // In code that wasn't assembled, such as a macro nobody calls yet, or on
    // a line that has moved: go by the name, nearest first.
    const near = (d: Definition) =>
      d.file === at.file ? Math.abs(d.line - at.line) : Infinity
    const found = [...(this.byName.get(word) ?? [])].sort((a, b) =>
      near(a) === near(b) ? 0 : near(a) - near(b),
    )
    return found.length ? settle(project, found[0]) : undefined
  }

  /** Every place a name is used, its definition first. */
  uses(definition: Definition): Array<Place> {
    const { definitions, references } = this.result
    const same = (d: Definition) =>
      d.name === definition.name &&
      d.file === definition.file &&
      d.col === definition.col
    // The line may have been found again after it moved.
    const matches = definitions.flatMap((d, i) => (same(d) ? [i] : []))
    const to =
      matches.find((i) => definitions[i].line === definition.line) ??
      matches.at(0)
    if (to === undefined) return [definition]
    const uses = references
      .filter((r) => r.to === to)
      .sort(
        (a, b) =>
          a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col,
      )
    return [definition, ...uses]
  }

  /** Help on the word at a place: an instruction, or a name with its comment. */
  help(project: Files, at: Place): Help | undefined {
    const text = lineOf(project, at)
    const word = wordAt(text, at.col)
    if (!word || inComment(text, at.col)) return undefined
    const definition = this.definition(project, at)
    if (definition)
      return {
        k: 'name',
        definition,
        comment: commentOn(project, definition),
      }
    if (!MNEMONICS.has(word.toLowerCase())) return undefined
    const help = opcodeHelp(word)
    if (!help) return undefined
    const opcodes = this.result.lines.flatMap((l) =>
      l.file === at.file && l.line === at.line && l.opcode !== undefined
        ? [l.opcode]
        : [],
    )
    return { k: 'opcode', help, used: new Set(opcodes) }
  }
}

/** The project file named in quotes at a place, as in `#import "lib.asm"`. */
export function fileAt(project: Files, at: Place): string | undefined {
  for (const m of lineOf(project, at).matchAll(/"([^"]+)"/g)) {
    if (at.col < m.index + 1 || at.col > m.index + m[0].length + 1) continue
    const folder = at.file.slice(0, Math.max(0, at.file.lastIndexOf('/')))
    for (const base of [folder, '']) {
      const path = joinPath(base, m[1])
      if (path !== undefined && findFile(project, path)) return path
    }
  }
  return undefined
}

function linesOf(project: Files, path: string): Array<string> {
  const file = findFile(project, path)
  return file && isText(file) ? file.text.split(/\r\n?|\n/) : []
}

export const lineOf = (project: Files, { file, line }: Place): string =>
  linesOf(project, file)[line - 1] ?? ''

/** The name touching a column: `loop`, or `!loop-` for a multi label. */
export function wordAt(text: string, col: number): string | undefined {
  // Numbers too, or the `d020` in `$d020` would be a name.
  for (const m of text.matchAll(
    /\$[\da-fA-F]+|!(?:[A-Za-z_]\w*)?(?:\++|-+|:)|[A-Za-z_]\w*/g,
  ))
    if (col >= m.index + 1 && col <= m.index + m[0].length + 1)
      return m[0].startsWith('$') ? undefined : m[0]
  return undefined
}

function inComment(text: string, col: number): boolean {
  const at = commentStart(text)
  return at >= 0 && col > at
}

/** Where a line's // comment starts, or -1. */
function commentStart(text: string): number {
  const m = /^(?:[^"/]|"(?:[^"\\]|\\.)*"|\/(?!\/))*\/\//.exec(text)
  return m ? m[0].length - 2 : -1
}

/** The definition where it is now, if lines were added or removed above it. */
function settle(project: Files, d: Definition): Definition {
  const lines = linesOf(project, d.file)
  const fits = (line: number) =>
    (lines[line - 1] ?? '').startsWith(d.name, d.col - 1) ||
    (!d.name && (lines[line - 1] ?? '').startsWith('!', d.col - 1)) ||
    (lines[line - 1] ?? '').startsWith(`!${d.name}`, d.col - 1)
  for (let away = 0; away <= lines.length; away++)
    for (const line of [d.line - away, d.line + away])
      if (fits(line)) return { ...d, line }
  return d
}

/** What the author wrote beside a definition, or on the lines just above it. */
function commentOn(project: Files, d: Definition): string {
  const lines = linesOf(project, d.file)
  const comment = (text: string) => {
    const at = commentStart(text)
    return at < 0
      ? ''
      : text
          .slice(at)
          .replace(/^\/+\s?/, '')
          .trimEnd()
  }
  const beside = comment(lines[d.line - 1] ?? '')
  if (beside) return beside
  const above: Array<string> = []
  for (let i = d.line - 2; i >= 0 && above.length < 8; i--) {
    if (!/^\s*\/\//.test(lines[i])) break
    const text = comment(lines[i])
    // Not rulers such as // ---------
    if (/\w/.test(text)) above.unshift(text)
  }
  return above.join('\n')
}
