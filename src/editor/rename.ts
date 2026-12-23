import { tokenize } from '@/asm/lexer'
import { MNEMONICS } from '@/asm/opcodes'
import { findFile, isText } from '@/project/project'
import { CodeIndex } from './code-index'
import type { BuildResult } from '@/asm/build'
import type { Token } from '@/asm/lexer'
import type { AsmSymbol, Definition, Pos } from '@/asm/types'
import type { Project } from '@/project/project'
import type { Place } from './code-index'

type Files = Pick<Project, 'files'>

/** A name that can be changed, and where it is. */
export interface Renaming {
  name: string
  /** Where the name itself starts, in code that was assembled. */
  places: Array<Place>
  /**
   * The same word in code that wasn't: other branches of an #if, macros nobody
   * calls. It's probably the same name, but only the word says so.
   */
  unbuilt: Array<Place>
  /** Nothing else has this name, so those are safe to change too. */
  onlyOne: boolean
  /** Source files with the word that this build doesn't use. */
  elsewhere: Array<string>
}

const key = (p: Pick<Pos, 'file' | 'line' | 'col'>) =>
  `${p.file}:${p.line}:${p.col}`

/** What to change to rename the name at a place, or why that can't be done. */
export function planRename(
  whole: Files,
  result: BuildResult,
  at: Place,
): Renaming | string {
  // The project can have older copies of files that the build makes.
  const made = new Set(result.made)
  const project = { files: whole.files.filter((f) => !made.has(f.path)) }
  const start = new CodeIndex(result).definition(project, at)
  if (!start) return 'Put the cursor on a name to rename it'
  const { name } = start
  if (!name) return 'This label has no name'
  const { definitions, references } = result

  const group = sameThing(project, result, start)
  const spots: Array<Pos> = [
    ...definitions.filter((_, i) => group.has(i)),
    ...references.filter((r) => group.has(r.to)),
  ]
  const places = new Map<string, Place>()
  for (const spot of spots) {
    if (!findFile(project, spot.file)) continue
    const col = nameIn(project, spot, name)
    if (col === undefined)
      return `Can’t tell where ‘${name}’ is in ${key(spot)}`
    const place = { file: spot.file, line: spot.line, col }
    places.set(key(place), place)
  }
  if (!definitions.some((d, i) => group.has(i) && findFile(project, d.file)))
    return `‘${name}’ comes from ${start.file}, which the build makes`

  const onlyOne = definitions.every((d, i) => d.name !== name || group.has(i))
  const here = spots.some(
    (s) =>
      s.file === at.file &&
      s.line === at.line &&
      at.col >= s.col &&
      at.col <= s.endCol,
  )
  if (!here && !onlyOne)
    return `This code isn’t being assembled, and there are several called ‘${name}’: go to the one to rename`

  const built = new Set(
    [...definitions, ...references, ...result.lines].map((p) => p.file),
  )
  const unbuilt: Array<Place> = []
  const elsewhere: Array<string> = []
  const holders = new Set(
    definitions
      .filter((d) => d.kind === 'label' || d.kind === 'namespace')
      .map((d) => d.name),
  )
  const known = new Map<string, Array<Pos>>()
  for (const p of [...definitions, ...references]) {
    const line = `${p.file}:${p.line}`
    const list = known.get(line)
    if (list) list.push(p)
    else known.set(line, [p])
  }
  for (const f of project.files) {
    if (!isText(f) || !f.text.includes(name)) continue
    if (!built.has(f.path) && !/\.(asm|inc|s|a|lib)$/i.test(f.path)) continue
    const found = mentions(f.path, f.text, name, holders).filter(
      (t) =>
        !known
          .get(`${t.file}:${t.line}`)
          ?.some((p) => t.col >= p.col && t.col < p.endCol),
    )
    if (built.has(f.path)) unbuilt.push(...found)
    else if (found.length) elsewhere.push(f.path)
  }
  return { name, places: [...places.values()], unbuilt, onlyOne, elsewhere }
}

/**
 * Definitions that have to keep the same name: a use can mean one or another
 * when several programs share a file, and a .sym file repeats the labels of
 * the program it came from.
 */
function sameThing(
  project: Files,
  { definitions, references }: BuildResult,
  start: Definition,
): Set<number> {
  const first = definitions.findIndex((d) => key(d) === key(start))
  const group = new Set([first])
  const uses = new Map<string, Array<number>>()
  for (const r of references) {
    const list = uses.get(key(r))
    if (list) list.push(r.to)
    else uses.set(key(r), [r.to])
  }
  const shared = [...uses.values()].filter((to) => to.length > 1)
  const made = (d: Definition) => !findFile(project, d.file)
  for (let size = 0; size !== group.size;) {
    size = group.size
    for (const to of shared)
      if (to.some((i) => group.has(i))) to.forEach((i) => group.add(i))
    const mine = [...group].map((i) => definitions[i])
    definitions.forEach((d, i) => {
      if (group.has(i) || d.name !== start.name || d.value === undefined) return
      if (mine.some((m) => m.value === d.value && made(m) !== made(d)))
        group.add(i)
    })
  }
  return group
}

/** Column of the name in what was written there, such as `@name` or `!name-`. */
function nameIn(project: Files, at: Pos, name: string): number | undefined {
  const file = findFile(project, at.file)
  if (!file || !isText(file)) return undefined
  const line = file.text.split(/\r\n|\r|\n/)[at.line - 1] ?? ''
  const found = line.slice(at.col - 1, at.endCol - 1).indexOf(name)
  return found < 0 ? undefined : at.col + found
}

const NOTHING = () => undefined
/** After these comes a name of another sort. */
const OTHER_NAMES = new Set(['segment', 'segmentdef', 'cpu', 'encoding'])

/** Where a name seems to be used, going by the words alone. */
function mentions(
  file: string,
  text: string,
  name: string,
  holders: ReadonlySet<string>,
): Array<Place> {
  // Without the preprocessor's lines, every branch of an #if counts.
  const lines = text.split(/\r\n|\r|\n/)
  const source = lines.map((l) => (/^[ \t]*#[a-z]/.test(l) ? '' : l)).join('\n')
  const tokens = tokenize(file, source, {
    defines: new Set(),
    once: new Set(),
    report: NOTHING,
    resolve: NOTHING,
  })
  const found: Array<Place> = []
  let brackets = 0
  /** In the braces of a .struct, which hold its fields. */
  let fields = false
  const is = (t: Token | undefined, value: string) =>
    t?.type === 'op' && t.value === value
  tokens.forEach((t, i) => {
    const before = tokens.at(i - 1)
    if (is(t, '[')) brackets++
    if (is(t, ']')) brackets--
    if (is(t, '{'))
      fields = tokens[i - 2]?.value === 'struct' && is(tokens[i - 3], '.')
    if (is(t, '}')) fields = false
    if (t.type !== 'id' || t.value !== name || fields) return
    if (i > 0 && is(before, '.')) {
      // A directive, or a part of something: only if that's a scope we know
      const owner = tokens.at(i - 2)
      if (i < 2 || before?.ws || owner?.type !== 'id') return
      if (!holders.has(owner.value)) return
    }
    if (i > 1 && is(tokens[i - 2], '.') && OTHER_NAMES.has(before?.value ?? ''))
      return
    if (brackets > 0 && is(tokens[i + 1], '=')) return
    found.push({ file, line: t.line, col: t.col })
  })
  return found
}

/** What's wrong with a new name, before trying it. */
export function badName(name: string): string | undefined {
  if (!/^[A-Za-z_]\w*$/.test(name))
    return 'A name is letters, digits and _, and doesn’t begin with a digit'
  if (MNEMONICS.has(name.toLowerCase()))
    return `‘${name}’ is an instruction, so it can’t be a name`
  return undefined
}

/** The files with the name changed at these places. */
export function renamed(
  files: Project['files'],
  places: Array<Place>,
  from: string,
  to: string,
): Project['files'] {
  return files.map((f) => {
    const here = places.filter((p) => p.file === f.path)
    if (!here.length || !isText(f)) return f
    // Every other item is a line's ending, kept as it is.
    const parts = f.text.split(/(\r\n|\r|\n)/)
    for (const { line, col } of [...here].sort((a, b) => b.col - a.col)) {
      const text = parts[(line - 1) * 2]
      parts[(line - 1) * 2] =
        text.slice(0, col - 1) + to + text.slice(col - 1 + from.length)
    }
    return { ...f, text: parts.join('') }
  })
}

/**
 * Whether the renamed source still means the same: the same program, and every
 * name still leads to the same place. Says what's wrong otherwise.
 */
export function changed(
  before: BuildResult,
  after: BuildResult,
  places: Array<Place>,
  from: string,
  to: string,
): string | undefined {
  if (!after.ok) {
    const d = after.diagnostics.find((x) => x.severity === 'error')
    return d
      ? `That doesn’t work: ${d.message} (${d.file}:${d.line})`
      : 'That doesn’t work: it can’t be assembled any more'
  }
  const edits = new Map<string, Array<number>>()
  for (const p of places) {
    const line = `${p.file}:${p.line}`
    edits.set(line, [...(edits.get(line) ?? []), p.col])
  }
  const moved = (p: Pos) => {
    const cols = edits.get(`${p.file}:${p.line}`) ?? []
    const shift = cols.filter((c) => c < p.col).length
    return key({ ...p, col: p.col + shift * (to.length - from.length) })
  }
  const links = (r: BuildResult, place: (p: Pos) => string) =>
    r.references
      .map((use) => `${place(use)} ${place(r.definitions[use.to])}`)
      .sort()
      .join('\n')
  if (links(before, moved) !== links(after, key))
    return `‘${to}’ already means something else in some of this code`
  if (output(before) !== output(after))
    return 'That would change the program, not only the name'
  return undefined
}

/** Everything that was made, to compare. */
function output(r: BuildResult): string {
  return [
    ...(r.program ? [r.program] : []),
    // These are lists of names.
    ...r.files.filter((f) => !/\.sym$/i.test(f.name)),
    ...(r.others?.programs.map((p) => ({
      name: `${p.path} ${p.ok}`,
      bytes: [p.crc],
    })) ?? []),
    ...r.blocks.map((b) => ({ name: `${b.start}`, bytes: b.bytes })),
  ]
    .map((f) => `${f.name} ${f.bytes.join()}`)
    .join('\n')
}

/** Change names in an address as typed (`outer.loop + 1`) to what they are now. */
export function renameAddress(
  where: string,
  before: Array<AsmSymbol>,
  after: Array<AsmSymbol>,
): string {
  if (before.length !== after.length) return where
  return where.replace(/[A-Za-z_][\w.]*/g, (word) => {
    const i = before.findIndex((s) => s.name === word)
    return i >= 0 && before[i].value === after[i].value ? after[i].name : word
  })
}
