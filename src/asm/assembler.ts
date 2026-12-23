import { AsmError, cantFind } from './types'
import { tokenize } from './lexer'
import { parse } from './parser'
import { CPUS } from './opcodes'
import { ENCODINGS, encodeChar } from './encoding'
import { Scope } from './scope'
import { DISK_DEFAULTS, formatOf, makeDisk, typeByte } from './disk'
import { Segment, basicUpstart, flatten, withLoadAddress } from './segments'
import {
  ArgValue,
  CharValue,
  HashValue,
  ListValue,
  SidValue,
  StructValue,
  UNKNOWN,
  VectorValue,
  parseSid,
  text,
  typeName,
} from './values'
import { BUILTINS, CONSTANTS, bits, callMethod, num, operate } from './library'
import type { DiskFile } from './disk'
import type { Encoding } from './encoding'
import type { Mode, OpcodeTable } from './opcodes'
import type { ArgMode, Expr, Operand, Param, Stmt } from './ast'
import type { Callable, Sym, SymbolKind } from './scope'
import type { Intermediate, Piece } from './segments'
import type { Value } from './values'
import type { Host } from './library'
import type {
  AsmSymbol,
  AssembleOptions,
  AssembleResult,
  Definition,
  Diagnostic,
  LineSpan,
  OutputFile,
  Pos,
  Reference,
} from './types'

const MAX_PASSES = 40
/** Stops runaway loops, in statements and expressions per pass. */
const MAX_STEPS = 30_000_000
const MAX_DEPTH = 200
/** Scopes last until the end of the next pass, so these cost memory. */
const MAX_RUNS = 200_000
/** Bytes in one pass: room for the biggest cartridges. */
const MAX_BYTES = 8 * 1024 * 1024
const MAX_ERRORS = 100
/** Segments for cartridges go past the C64's 64K, but not this far. */
const MAX_ADDRESS = 0x1000000

/** What a function body handed back with .return. */
class Returned {
  constructor(readonly value: Value) {}
}

interface Files {
  read: (name: string, from: string) => Uint8Array | undefined
  path: (name: string, from: string) => string | undefined
}

/** Assemble a program. Never throws for a mistake in the source: see `diagnostics`. */
export function assemble(options: AssembleOptions): AssembleResult {
  const parseErrors: Array<Diagnostic> = []
  const report = (d: Diagnostic) => parseErrors.push(d)
  const files = fileFinder(options)
  const decoder = new TextDecoder()
  const defines = new Set(options.defines)
  const once = new Set<string>()
  const open: Array<string> = []

  const load = (path: string): Array<Stmt> => {
    if (once.has(path)) return []
    const bytes = options.readFile(path)
    if (!bytes) return []
    open.push(path)
    // Tokens of an import are read when the parser reaches it, but its
    // #defines have to act on the lines after it: so read them in order here.
    const imported: Array<Array<Stmt>> = []
    const tokens = tokenize(path, decoder.decode(bytes), {
      defines,
      once,
      report,
      resolve: (name, from, pos) => {
        const found = files.path(name, from)
        if (!found) throw cantFind(name, pos)
        if (open.includes(found))
          throw new AsmError(`"${name}" imports itself`, pos)
        if (once.has(found)) return undefined
        imported.push(load(found))
        return found
      },
    })
    open.pop()
    return parse(tokens, {
      report,
      importFile: () => imported.shift() ?? [],
    })
  }

  const empty: AssembleResult = {
    ok: false,
    diagnostics: parseErrors,
    prg: null,
    files: [],
    blocks: [],
    symbols: [],
    definitions: [],
    references: [],
    lines: [],
    breakpoints: [],
    output: [],
    passes: 0,
  }
  if (!options.readFile(options.main)) {
    report({
      severity: 'error',
      message: `Can't find the file "${options.main}"`,
      file: options.main,
      line: 1,
      col: 1,
      endCol: 2,
    })
    return empty
  }
  const program = load(options.main)
  if (parseErrors.length) return empty

  const early = new Early()
  let last: Pass | undefined
  for (let n = 1; n <= MAX_PASSES; n++) {
    const pass: Pass = new Pass(n, options, files, load, last, early)
    pass.run(program)
    const settled = last !== undefined && last.signature === pass.signature
    // The pass before last isn't needed again: let it go.
    if (last) last.release()
    last = pass
    if (pass.fatal || settled) return pass.result(empty)
  }
  const result = (last as Pass).result(empty)
  result.ok = false
  // Those say why, and where.
  if (early.found.length) return result
  result.diagnostics.unshift({
    severity: 'error',
    message:
      'The labels never settle: an address depends on itself, directly or not',
    file: options.main,
    line: 1,
    col: 1,
    endCol: 2,
  })
  return result
}

/** Looks beside the file that asks, then from the project's top, then in libDirs. */
function fileFinder(options: AssembleOptions): Files {
  const path = (name: string, from: string) => {
    const folder = from.includes('/')
      ? from.slice(0, from.lastIndexOf('/'))
      : ''
    for (const base of [folder, '', ...(options.libDirs ?? [])]) {
      const full = joinPath(base, name)
      if (full !== undefined && options.readFile(full)) return full
    }
    return undefined
  }
  return {
    path,
    read: (name, from) => {
      const found = path(name, from)
      return found === undefined ? undefined : options.readFile(found)
    },
  }
}

/** Join and tidy a path; undefined if it climbs out of the project. */
export function joinPath(base: string, name: string): string | undefined {
  const out: Array<string> = []
  const all = name.startsWith('/') ? name : `${base}/${name}`
  for (const part of all.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (!out.length) return undefined
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/** Methods that put values away, known or not. */
const KEEPS = new Set(['add', 'addAll', 'put', 'set'])

/** What had to be known the first time through, but rests on something below. */
class Early {
  readonly found: Array<{ pos: Pos; name?: string }> = []
  /** Each .asserterror that was right because of one. */
  readonly asserted = new Set<Pos>()
}

class Pass {
  readonly root: Scope
  private readonly main: string
  /** The table called cmdLineVars: programs may change it. */
  private readonly vars = new HashValue()
  signature = ''
  fatal = false

  private readonly host: Host
  private readonly diagnostics: Array<Diagnostic> = []
  private readonly seen = new Set<string>()
  private readonly segments = new Map<string, Segment>()
  private readonly output: Array<string> = []
  private readonly lines: Array<LineSpan> = []
  private readonly breakpoints: Array<number> = []
  private readonly outFiles: Array<{
    params: Array<Param>
    /** For .disk: its files' settings. */
    disk?: Array<Array<Param>>
    pos: Pos
    scope: Scope
  }> = []
  private readonly structs = new Map<
    string,
    { fields: Array<string>; site: Definition }
  >()
  /** What is defined and used where, by the place in the source. */
  private readonly sites = new Map<Pos, Definition>()
  private readonly uses = new Map<Pos, Definition>()
  private usesSegmentOut = false

  private segment: Segment
  private scope: Scope
  private pos: Pos
  /** Runtime address minus where the byte goes (.pseudopc). */
  private shift = 0
  private inPseudopc = false
  private encoding: Encoding = 'screencode_mixed'
  private cpu: OpcodeTable = CPUS._6502
  private steps = 0
  private depth = 0
  private runs = 0
  private emitted = 0
  private inFunction = 0
  private breakNext = false
  /** What `*` is inside .byte and .fill: where the statement starts. */
  private star: number | undefined
  private seed = 0x2f6e2b1
  /** Set while evaluating, when something further down was looked up. */
  private late = false
  /** The last name that couldn't be found, and all of them. */
  private lost: string | undefined
  private readonly allLost = new Set<string>()
  /** The address given to .pseudopc rests on something further down. */
  private shiftLate = false

  constructor(
    private readonly number: number,
    { main, vars = {} }: AssembleOptions,
    private readonly files: Files,
    private readonly loadSource: (path: string) => Array<Stmt>,
    private last: Pass | undefined,
    private readonly early: Early,
  ) {
    this.main = main
    for (const [key, value] of Object.entries(vars))
      this.vars.map.set(key, { key, value })
    this.root = new Scope(undefined, last?.root)
    this.root.callables = new Map()
    this.scope = this.root
    this.pos = { file: main, line: 1, col: 1, endCol: 2 }
    this.segment = new Segment('Default', {
      ...intermediate(),
      start: 0x2000,
      late: false,
      virtual: false,
    })
    this.segments.set('Default', this.segment)
    this.host = {
      char: (ch) => encodeChar(ch, this.encoding),
      load: (name) => this.file(name),
      random: () => this.random(),
    }
  }

  /** Drop links to older passes, or every pass would stay in memory. */
  release() {
    this.last = undefined
    const drop = (s: Scope) => {
      s.prev = undefined
      s.children.forEach(drop)
    }
    drop(this.root)
  }

  run(program: Array<Stmt>) {
    try {
      this.hoist(program, this.root)
      this.body(program)
    } catch (e) {
      if (e instanceof RangeError) {
        this.report(new AsmError('This is nested too deeply to assemble'))
      } else if (!(e instanceof AsmError)) throw e
      else this.report(e)
      this.fatal = true
    }
    this.signature = this.sign()
  }

  // --- Results -------------------------------------------------------------

  private sign(): string {
    const parts: Array<string> = []
    const walk = (s: Scope) => {
      for (const [name, sym] of s.symbols)
        if (sym.kind === 'label') parts.push(`${name}=${text(sym.value)}`)
      for (const [name, list] of s.multi)
        parts.push(`!${name}=${list.map((x) => text(x.value)).join()}`)
      s.children.forEach(walk)
    }
    walk(this.root)
    for (const seg of this.segments.values())
      for (const b of seg.blocks) {
        parts.push(`${seg.name}:${b.start}+${b.bytes.length}`)
        if (this.usesSegmentOut) parts.push(b.bytes.join())
      }
    return parts.join('\n')
  }

  result(empty: AssembleResult): AssembleResult {
    const files: Array<OutputFile> = []
    let prg: Uint8Array | null = null
    const attempt = (pos: Pos, run: () => void) => {
      this.pos = pos
      try {
        run()
      } catch (e) {
        if (!(e instanceof AsmError)) throw e
        this.report(e)
      }
    }
    const start = { file: this.main, line: 1, col: 1, endCol: 2 }
    for (const seg of this.segments.values()) {
      attempt(start, () => {
        for (const b of seg.blocks)
          if (b.end > MAX_ADDRESS || b.start < 0)
            throw new AsmError(
              `'${b.name}' in segment ${seg.name} is at an address that can't be used`,
            )
        const memory = flatten(this.pieces(seg), seg.options, seg.name)
        // A program must be in memory; other segments can be a cartridge's.
        const program = seg.name === 'Default' || seg.options.outPrg
        for (const b of seg.blocks)
          if (b.end > 0x10000 && program)
            throw new AsmError(
              `'${b.name}' in segment ${seg.name} runs past the end of memory ($ffff)`,
            )
        if (!memory) return
        if (seg.name === 'Default')
          prg = withLoadAddress(memory.start, memory.bytes)
        const { outPrg, outBin } = seg.options
        if (outPrg)
          files.push({
            name: this.outName(outPrg),
            bytes: withLoadAddress(memory.start, memory.bytes),
          })
        if (outBin)
          files.push({ name: this.outName(outBin), bytes: memory.bytes })
      })
    }
    for (const out of this.outFiles) {
      attempt(out.pos, () => {
        this.scope = out.scope
        if (out.disk) files.push(this.outputDisk(out.params, out.disk))
        else files.push(...this.outputFile(out.params))
      })
    }
    this.reportEarly()
    const ok = !this.diagnostics.some((d) => d.severity === 'error')
    return {
      ...empty,
      ok,
      diagnostics: this.diagnostics,
      prg: ok ? prg : null,
      files: ok ? files : [],
      blocks: [...this.segments.values()].flatMap((seg) =>
        seg.blocks
          .filter((b) => b.bytes.length)
          .map((b) => ({
            segment: seg.name,
            name: b.name,
            start: b.start,
            bytes: Uint8Array.from(b.bytes),
            virtual: b.virtual,
          })),
      ),
      symbols: this.symbolList(),
      ...this.index(),
      lines: this.lines,
      breakpoints: this.breakpoints,
      output: this.output,
      passes: this.number,
    }
  }

  /**
   * KickAssembler decides what to assemble the first time through, when labels
   * further down aren't known, so it can't take these.
   */
  private reportEarly() {
    for (const { pos, name } of this.early.found) {
      // A name that isn't anywhere has been reported as that.
      if (name === undefined ? this.allLost.size : this.allLost.has(name))
        continue
      this.report(
        new AsmError(
          `${name === undefined ? 'This depends on something' : `This depends on '${name}', which is`} further down, but has to be known here: move it below that`,
          pos,
        ),
      )
    }
  }

  /** Evaluate what decides how much is assembled: see reportEarly. */
  private now(e: Expr): Value {
    this.lost = undefined
    const v = this.value(e)
    if (v === UNKNOWN && this.number === 1)
      this.early.found.push({ pos: e.pos, name: this.lost })
    return v
  }

  private symbolList(): Array<AsmSymbol> {
    const out: Array<AsmSymbol> = []
    const walk = (s: Scope, prefix: string) => {
      for (const [name, sym] of s.symbols) {
        if (typeof sym.value === 'number')
          out.push({ name: prefix + name, kind: sym.kind, value: sym.value })
        if (sym.scope) walk(sym.scope, `${prefix}${name}.`)
        sym.runs?.forEach((run, i) => walk(run, `${prefix}${name}[${i}].`))
      }
    }
    walk(this.root, '')
    return out
  }

  /** Definitions and uses, once each however often their code ran. */
  private index(): Pick<AssembleResult, 'definitions' | 'references'> {
    const key = (p: Pos) => `${p.file}:${p.line}:${p.col}`
    const definitions: Array<Definition> = []
    const known = new Map<string, number>()
    for (const site of this.sites.values()) {
      if (known.has(key(site))) continue
      known.set(key(site), definitions.length)
      definitions.push(site)
    }
    const references = new Map<string, Reference>()
    for (const [{ file, line, col, endCol }, site] of this.uses) {
      const to = known.get(key(site))
      const use = { file, line, col, endCol }
      if (to !== undefined) references.set(key(use), { ...use, to })
    }
    return { definitions, references: [...references.values()] }
  }

  /** Note where a name is defined. Loops and macros come by many times. */
  private site(
    at: Pos,
    name: string,
    kind: Definition['kind'],
    more: { value?: Value; params?: Array<string> } = {},
  ): Definition {
    const { params, value } = more
    const plain =
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'boolean'
        ? value
        : undefined
    const old = this.sites.get(at)
    if (old) {
      if (old.value !== plain) old.value = undefined
      return old
    }
    const { file, line, col, endCol } = at
    const site = { file, line, col, endCol, name, kind, params, value: plain }
    this.sites.set(at, site)
    return site
  }

  private used(at: Pos, site: Definition | undefined) {
    if (site) this.uses.set(at, site)
  }

  private outName(name: string): string {
    const stem = this.main.replace(/^.*\//, '').replace(/\.[^.]*$/, '')
    return name.replaceAll('%o', stem)
  }

  private outputFile(params: Array<Param>): Array<OutputFile> {
    const own = new Map<string, Value>()
    const settings = this.intermediate(params, (p, value) => {
      if (!['name', 'type', 'mbfiles'].includes(p.name)) return false
      own.set(p.name, value())
      return true
    })
    const name = own.get('name')
    if (typeof name !== 'string')
      throw new AsmError('.file needs a name, like [name="game.prg"]')
    const bin = own.get('type') === 'bin'
    const save = (file: string, start: number, bytes: Uint8Array) => ({
      name: this.outName(file),
      bytes: bin ? bytes : withLoadAddress(start, bytes),
    })
    const pieces = this.gather(settings, (seg) => seg)
    if (own.get('mbfiles'))
      return pieces.map((p) =>
        save(
          name.replace(/(\.[^.]*)?$/, (ext) => `_${p.name}${ext}`),
          p.start,
          Uint8Array.from(p.bytes),
        ),
      )
    const memory = flatten(pieces, settings, `.file "${name}"`)
    return memory ? [save(name, memory.start, memory.bytes)] : []
  }

  private outputDisk(
    params: Array<Param>,
    files: Array<Array<Param>>,
  ): OutputFile {
    const options = { ...DISK_DEFAULTS }
    let filename: string | undefined
    let showInfo = false
    const setting = (p: Param): Value => (p.value ? this.value(p.value) : true)
    for (const p of params) {
      this.pos = p.pos
      switch (p.name) {
        case 'filename':
          filename = text(setting(p))
          break
        case 'name':
        case 'id':
          options[p.name] = text(setting(p))
          break
        case 'format':
          options.format = text(setting(p))
          formatOf(options.format)
          break
        case 'interleave':
          options.interleave = num(setting(p), this.host)
          break
        case 'dontSplitFilesOverDir':
        case 'storeFilesInDir':
          options[p.name] = setting(p) === true
          break
        case 'showInfo':
          showInfo = setting(p) === true
          break
        default:
          throw new AsmError(`There is no setting '${p.name}'`, p.pos)
      }
    }
    if (filename === undefined)
      throw new AsmError('.disk needs a filename, like [filename="game.d64"]')
    const { disk, info } = makeDisk(
      files.map((f) => this.diskFile(f)),
      options,
    )
    if (showInfo) this.output.push(`Info for disk '${options.name}'`, ...info)
    return { name: this.outName(filename), bytes: disk }
  }

  private diskFile(params: Array<Param>): DiskFile {
    const file: DiskFile = {
      name: '',
      type: 'prg',
      bytes: new Uint8Array(),
      hide: false,
    }
    const own = { named: false, address: true }
    if (params.length) this.pos = params[0].pos
    const settings = this.intermediate(params, (p, value) => {
      switch (p.name) {
        case 'name':
          file.name = text(value())
          own.named = true
          return true
        case 'type':
          file.type = text(value())
          this.at(p.pos, () => typeByte(file.type))
          return true
        case 'hide':
          file.hide = value() === true
          return true
        case 'interleave':
          file.interleave = num(value(), this.host)
          return true
        case 'noStartAddr':
          own.address = value() !== true
          return true
      }
      return false
    })
    if (!own.named)
      throw new AsmError('A file on a disk needs a name, like [name="GAME"]')
    const memory = flatten(
      this.gather(settings, (seg) => seg),
      settings,
      `"${file.name}"`,
    )
    if (memory)
      // Only programs begin with their address, whatever noStartAddr says
      file.bytes =
        own.address && /^prg<?$/i.test(file.type)
          ? withLoadAddress(memory.start, memory.bytes)
          : memory.bytes
    return file
  }

  /** Everything a segment holds, with what it includes from elsewhere. */
  private pieces(seg: Segment, from: Array<Segment> = []): Array<Piece> {
    if (from.includes(seg))
      throw new AsmError(`Segment ${seg.name} includes itself`)
    return [
      ...this.gather(seg.options, (s) => s, [...from, seg]),
      ...seg.blocks.filter((b) => !b.virtual),
    ]
  }

  private gather(
    settings: Intermediate,
    pick: (s: Segment) => Segment,
    from: Array<Segment> = [],
    segments = this.segments,
  ): Array<Piece> {
    const out: Array<Piece> = []
    for (const name of settings.segments) {
      const seg = segments.get(name)
      if (!seg) throw new AsmError(`There is no segment '${name}'`)
      const inner = this.pieces(pick(seg), from)
      const { fill, min, max } = seg.options
      if (fill && min !== undefined && max !== undefined) {
        const memory = flatten(inner, seg.options, seg.name)
        if (memory) out.push({ ...memory, name: seg.name })
      } else out.push(...inner)
    }
    for (const name of settings.prgFiles) {
      const bytes = this.file(name)
      out.push({
        start: bytes[0] | (bytes[1] << 8),
        name,
        bytes: bytes.slice(2),
      })
    }
    for (const name of settings.sidFiles) {
      const sid = parseSid(this.file(name))
      out.push({ start: Number(sid.info.location), name, bytes: sid.data })
    }
    if (settings.upstart !== undefined)
      out.push({
        start: 0x0801,
        name: 'BasicUpstart',
        bytes: basicUpstart(settings.upstart),
      })
    return out
  }

  // --- Small helpers -------------------------------------------------------

  private report(e: AsmError, severity: 'error' | 'warning' = 'error') {
    const { file, line, col, endCol } = e.pos ?? this.pos
    const key = `${file}:${line}:${col}:${e.message}`
    if (this.seen.has(key) || this.diagnostics.length >= MAX_ERRORS) return
    this.seen.add(key)
    this.diagnostics.push({
      severity,
      message: e.message,
      file,
      line,
      col,
      endCol,
      ...(e.missing && { missing: e.missing }),
    })
  }

  /** The same numbers on every pass and every build, so results can settle. */
  private random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  private file(name: string): Uint8Array {
    const bytes = this.files.read(name, this.pos.file)
    if (!bytes) throw cantFind(name)
    return bytes
  }

  private tick() {
    if (++this.steps > MAX_STEPS) this.runaway()
  }

  private runaway(): never {
    this.fatal = true
    throw new RangeStop('This runs for too long: is there an endless loop?')
  }

  /** Addresses here rest on something further down. */
  private get lateHere(): boolean {
    return this.segment.open().late || this.shiftLate
  }

  /** The first time through, such addresses aren't known at all. */
  private get guessing(): boolean {
    return this.number === 1 && this.lateHere
  }

  private get pc(): number {
    return this.segment.open().end + this.shift
  }

  private emit(...bytes: Array<number>) {
    if ((this.emitted += bytes.length) > MAX_BYTES) this.runaway()
    const block = this.segment.open()
    if (this.breakNext) {
      this.breakpoints.push(block.end + this.shift)
      this.breakNext = false
    }
    for (const b of bytes) block.bytes.push(b & 0xff)
  }

  private define(
    scope: Scope,
    name: string,
    kind: SymbolKind,
    value: Value,
    late: boolean,
    at?: Pos,
  ): Sym {
    const old = scope.symbols.get(name)
    if (old) throw new AsmError(`'${name}' is already defined`)
    const site =
      at && this.site(at, name, kind, kind === 'var' ? {} : { value })
    const sym: Sym = { kind, value, late, site }
    scope.symbols.set(name, sym)
    return sym
  }

  private within<T>(scope: Scope, run: () => T): T {
    const outer = this.scope
    this.scope = scope
    try {
      return run()
    } finally {
      this.scope = outer
    }
  }

  /** Evaluate and say whether it rests on something further down. */
  private lately(e: Expr): { value: Value; late: boolean } {
    const outer = this.late
    this.late = false
    const value = this.value(e)
    // (Evaluating may have set it, which TypeScript can't see.)
    const late = (this.late as boolean) || value === UNKNOWN
    this.late = outer || late
    return { value, late }
  }

  private number_(e: Expr, now = false): number | typeof UNKNOWN {
    const v = now ? this.now(e) : this.value(e)
    if (v === UNKNOWN) return v
    return this.at(e.pos, () => num(v, this.host))
  }

  private string(e: Expr): string {
    const v = this.value(e)
    if (typeof v === 'string') return v
    throw new AsmError(`Expected a string but this is ${typeName(v)}`, e.pos)
  }

  /** Errors without a place of their own get this one. */
  private at<T>(pos: Pos, run: () => T): T {
    try {
      return run()
    } catch (e) {
      if (e instanceof AsmError && !e.pos)
        throw e instanceof RangeStop
          ? e
          : new AsmError(e.message, pos, e.missing)
      throw e
    }
  }

  // --- Expressions ---------------------------------------------------------

  private value(e: Expr): Value {
    this.tick()
    switch (e.k) {
      case 'num':
      case 'str':
        return e.value
      case 'char':
        return new CharValue(e.value)
      case 'pc': {
        if (this.lateHere) this.late = true
        return this.guessing ? UNKNOWN : (this.star ?? this.pc)
      }
      case 'id': {
        const sym = this.symbol(e)
        if (sym) return this.use(sym)
        if (e.name === 'cmdLineVars') return this.vars
        const constant = CONSTANTS.get(e.name)
        if (constant !== undefined) return constant
        return this.missing(e.name, e.pos)
      }
      case 'multi': {
        const sym = this.scope.findMulti(e.name, e.steps)
        this.used(e.pos, sym?.site)
        if (sym) return this.use(sym)
        const sign = (e.steps > 0 ? '+' : '-').repeat(Math.abs(e.steps))
        const name = `!${e.name}${sign}`
        if (this.number > 1 && e.name && this.scope.find(e.name))
          throw new AsmError(
            `Can't find '${name}': for that, the label has to be written !${e.name}:`,
            e.pos,
          )
        return this.missing(name, e.pos)
      }
      case 'field':
        return this.field(e)
      case 'index': {
        const sym = this.symbol(e)
        if (sym) return this.use(sym)
        return this.number === 1
          ? this.unknown()
          : this.missing('this loop', e.pos)
      }
      case 'call':
        return this.at(e.pos, () => this.call(e))
      case 'unary':
        return this.unary(e)
      case 'binary':
        return this.binary(e)
      case 'ternary': {
        const test = this.now(e.test)
        if (test === UNKNOWN) return this.unknown()
        return this.value(this.truth(test, e.test.pos) ? e.yes : e.no)
      }
      case 'assign': {
        const { value, late } = this.lately(e.value)
        const v =
          e.op === '='
            ? value
            : this.at(e.pos, () =>
                operate(e.op[0], this.value(e.target), value, this.host),
              )
        this.assign(e.target, v, late)
        return v
      }
      case 'step': {
        const old = this.value(e.target)
        if (old !== UNKNOWN)
          this.assign(
            e.target,
            this.at(e.pos, () => num(old, this.host)) + e.by,
            false,
          )
        return old
      }
      case 'pattern':
        throw new AsmError('A list in [ ] only works in .fill', e.pos)
    }
  }

  private unknown(): typeof UNKNOWN {
    this.late = true
    return UNKNOWN
  }

  private use(sym: Sym): Value {
    if (sym.late) this.late = true
    return sym.value
  }

  private missing(name: string, pos: Pos): typeof UNKNOWN {
    this.lost = name
    this.allLost.add(name)
    // On the first pass it may simply be further down.
    if (this.number > 1)
      this.report(
        new AsmError(
          `${name.startsWith('this') ? `Nothing here matches ${name}` : `Can't find '${name}'`}`,
          pos,
        ),
      )
    return this.unknown()
  }

  private truth(v: Value, pos: Pos): boolean {
    if (typeof v === 'boolean') return v
    throw new AsmError(`Expected true or false but this is ${typeName(v)}`, pos)
  }

  /** The symbol an expression names: `a`, `a.b`, `loop[2].b`. */
  private symbol(e: Expr): Sym | undefined {
    if (e.k === 'id' || e.k === 'field') {
      const sym =
        e.k === 'id'
          ? (e.root ? this.scope.root : this.scope).find(e.name)
          : this.symbol(e.object)?.scope?.own(e.name)
      this.used(e.at, sym?.site)
      return sym
    }
    if (e.k === 'index') {
      const n = this.value(e.index)
      if (n === UNKNOWN) return undefined
      const i = this.at(e.index.pos, () => num(n, this.host))
      const base = this.symbol(e.object)
      let run = base?.runs?.[i]
      let late = base?.late ?? false
      if (!run && e.object.k === 'id') {
        // The loop is still going round: later runs are in the last pass.
        for (let s: Scope | undefined = this.scope; s && !run; s = s.parent) {
          run = s.prev?.symbols.get(e.object.name)?.runs?.[i]
        }
        late = true
      }
      return run && { kind: 'label', value: null, late, scope: run }
    }
    return undefined
  }

  private field(e: Extract<Expr, { k: 'field' }>): Value {
    const sym = this.symbol(e)
    if (sym) return this.use(sym)
    const holder = this.symbol(e.object)
    if (holder?.scope && holder.value === null)
      return this.missing(exprPath(e), e.pos)
    if (e.object.k === 'index' && !holder)
      return this.missing(exprPath(e), e.pos)
    const self = this.value(e.object)
    if (self === UNKNOWN) return UNKNOWN
    if (self instanceof StructValue && self.fields.has(e.name))
      return self.fields.get(e.name) ?? null
    if (self instanceof SidValue && e.name in self.info)
      return self.info[e.name]
    if (holder?.kind === 'label') return this.missing(exprPath(e), e.pos)
    throw new AsmError(`There is no '${e.name}' in ${typeName(self)}`, e.pos)
  }

  private assign(target: Expr, value: Value, late: boolean) {
    if (target.k === 'id') {
      const from = target.root ? this.scope.root : this.scope
      for (let s: Scope | undefined = from; s; s = s.parent) {
        const sym = s.symbols.get(target.name)
        if (!sym) continue
        this.used(target.at, sym.site)
        if (sym.kind !== 'var')
          throw new AsmError(
            `'${target.name}' is a ${sym.kind}, so it can't be changed (use .var)`,
            target.pos,
          )
        sym.value = value
        sym.late = late
        return
      }
      throw new AsmError(
        `Can't find a variable called '${target.name}'`,
        target.pos,
      )
    }
    if (target.k === 'field') {
      const self = this.value(target.object)
      if (self === UNKNOWN) return
      if (self instanceof StructValue && self.fields.has(target.name)) {
        self.fields.set(target.name, value)
        return
      }
    }
    throw new AsmError("This can't be assigned to", target.pos)
  }

  private unary(e: Extract<Expr, { k: 'unary' }>): Value {
    const v = this.value(e.arg)
    if (v === UNKNOWN) return v
    if (e.op === '!') return !this.truth(v, e.arg.pos)
    return this.at(e.arg.pos, () => {
      if (v instanceof VectorValue && e.op === '-')
        return new VectorValue(-v.x, -v.y, -v.z)
      const n = num(v, this.host)
      switch (e.op) {
        case '-':
          return -n
        case '~':
          return bits('^', n, -1)
        case '<':
          return bits('&', n, 0xff)
        case '>':
          return bits('&', bits('>>', n, 8), 0xff)
        default:
          return n
      }
    })
  }

  private binary(e: Extract<Expr, { k: 'binary' }>): Value {
    const left = this.value(e.left)
    if (e.op === '&&' || e.op === '||') {
      if (left === UNKNOWN) return left
      const a = this.truth(left, e.left.pos)
      if (a === (e.op === '||')) return a
      const right = this.value(e.right)
      return right === UNKNOWN ? right : this.truth(right, e.right.pos)
    }
    const right = this.value(e.right)
    if (typeof left === 'number' && typeof right === 'number') {
      if (e.op === '+') return left + right
      if (e.op === '-') return left - right
      if (e.op === '*') return left * right
    }
    return this.at(e.pos, () => operate(e.op, left, right, this.host))
  }

  private call(e: Extract<Expr, { k: 'call' }>): Value {
    const args = e.args.map((a) => this.value(a))
    if (e.object) {
      const self = this.value(e.object)
      if (self === UNKNOWN) return UNKNOWN
      if (args.includes(UNKNOWN) && !KEEPS.has(e.name)) return UNKNOWN
      return callMethod(self, e.name, args, this.host)
    }
    const from = e.root ? this.scope.root : this.scope
    const fn = from.callable('function', e.name)
    if (fn) {
      this.used(e.at, fn.site)
      return this.callFunction(fn, args)
    }
    const struct = this.structs.get(e.name)
    if (struct) {
      const { fields } = struct
      this.used(e.at, struct.site)
      if (args.length && args.length !== fields.length)
        throw new AsmError(
          `${e.name} has ${fields.length} fields but this gives ${args.length}`,
        )
      return new StructValue(
        e.name,
        new Map(fields.map((f, i) => [f, args.length ? args[i] : null])),
      )
    }
    switch (e.name) {
      case 'getNamespace':
        return namespaceName(this.scope.home)
      case 'getFilename':
        return this.pos.file.replace(/^.*\//, '')
      case 'getPath':
        return this.pos.file.replace(/[^/]*$/, '')
      case 'LoadSid':
        return parseSid(this.file(String(args[0])))
      case 'LoadPicture':
      case 'createFile':
        throw new AsmError(`${e.name} isn't supported yet`)
    }
    const builtin = BUILTINS.get(e.name)
    if (!builtin) throw new AsmError(`There is no function '${e.name}'`)
    const [min, max, run] = builtin
    if (args.length < min || args.length > max)
      throw new AsmError(
        `${e.name} takes ${min === max ? min : `${min} or ${max}`} value${max === 1 ? '' : 's'} but this gives ${args.length}`,
      )
    if (args.includes(UNKNOWN)) return UNKNOWN
    return run(args, this.host)
  }

  private callFunction({ def, scope }: Callable, args: Array<Value>): Value {
    if (args.length !== def.params.length)
      throw new AsmError(
        `${def.name} takes ${def.params.length} values but this gives ${args.length}`,
      )
    const local = new Scope(scope, undefined)
    def.params.forEach((p, i) =>
      local.symbols.set(p, {
        kind: 'var',
        value: args[i],
        late: false,
        site: this.site(def.paramsAt[i], p, 'parameter'),
      }),
    )
    const result = this.deeper(() => {
      this.inFunction++
      try {
        return this.within(local, () => this.body(def.body))
      } finally {
        this.inFunction--
      }
    })
    return result ? result.value : null
  }

  private deeper<T>(run: () => T): T {
    if (++this.depth > MAX_DEPTH) {
      this.depth = 0
      this.fatal = true
      throw new RangeStop('This calls itself too many times')
    }
    try {
      return run()
    } finally {
      this.depth = Math.max(0, this.depth - 1)
    }
  }

  // --- Statements ----------------------------------------------------------

  /** Functions, macros and pseudocommands can be used above where they're defined. */
  private hoist(body: Array<Stmt>, into: Scope) {
    let scope = into
    for (const s of body) {
      if (s.k === 'filenamespace') scope = this.namespace(s, scope)
      else if (s.k === 'file') this.hoist(s.body, scope)
      else if (s.k === 'namespace') this.hoist(s.body, this.namespace(s, scope))
      else if (s.k === 'struct')
        this.structs.set(s.name, {
          fields: s.fields,
          site: this.site(s.at, s.name, 'struct', { params: s.fields }),
        })
      else if (s.k === 'def') this.addCallable(s, scope)
      else if (s.k === 'pseudopc' && s.body.k === 'block')
        this.hoist(s.body.body, scope)
      else if (s.k === 'zp') {
        const names = (scope.zeroPage ??= new Set<string>())
        for (const inner of s.body)
          if (inner.k === 'label') names.add(inner.label.name)
        this.hoist(s.body, scope)
      }
    }
  }

  private namespace(s: { name: string; at: Pos }, within: Scope): Scope {
    const scope = within.namespace(s.name)
    const sym = within.symbols.get(s.name)
    // Opened again: that's a use of the first.
    if (sym?.site) this.used(s.at, sym.site)
    else if (sym) sym.site = this.site(s.at, s.name, 'namespace')
    return scope
  }

  private addCallable(s: Extract<Stmt, { k: 'def' }>, scope: Scope) {
    const home = s.root ? scope.root : scope.home
    const key = `${s.what} ${s.name}`
    const old = home.callables?.get(key)
    if (old && old.def !== s) {
      this.report(
        new AsmError(`The ${s.what} '${s.name}' is already defined`, s.pos),
      )
      return
    }
    if (old) return
    const site = this.site(s.at, s.name, s.what, { params: s.params })
    home.callables?.set(key, { def: s, scope, site })
  }

  /** Run statements; a mistake in one doesn't stop the next. */
  private body(statements: Array<Stmt>): Returned | undefined {
    const outer = this.scope
    try {
      for (const s of statements) {
        this.pos = s.pos
        if (this.inFunction) {
          const result = this.run_(s)
          if (result) return result
          continue
        }
        try {
          this.run_(s)
        } catch (e) {
          if (!(e instanceof AsmError) || e instanceof RangeStop) throw e
          this.pos = s.pos
          this.report(e)
        }
      }
    } finally {
      // .filenamespace lasts to the end of its file
      this.scope = outer
    }
    return undefined
  }

  /** The body of an .if or a loop, in a scope of its own. */
  private inner(s: Stmt, scope: Scope): Returned | undefined {
    return this.within(scope, () => {
      if (s.k === 'block') {
        this.hoist(s.body, scope)
        return this.body(s.body)
      }
      this.pos = s.pos
      return this.run_(s)
    })
  }

  private run_(s: Stmt): Returned | undefined {
    this.tick()
    if (this.inFunction && !SCRIPT.has(s.k))
      throw new AsmError(
        "A function can't make code or data (use a macro)",
        s.pos,
      )
    const before = this.segment.current
    const from = before?.bytes.length ?? 0
    switch (s.k) {
      case 'nothing':
      case 'def':
      case 'struct':
        return undefined
      case 'label':
        this.label(s)
        return undefined
      case 'instr':
        this.instruction(s)
        break
      case 'block': {
        const scope = this.scope.child(s.id)
        return this.inner(s, scope)
      }
      case 'file':
        return this.body(s.body)
      case 'macro':
        this.expand(s, this.scope)
        return undefined
      case 'pseudo':
        this.expand(s, this.scope)
        return undefined
      case 'org': {
        const { value, late } = this.lately(s.start)
        const start =
          value === UNKNOWN
            ? 0
            : this.at(s.start.pos, () => Math.trunc(num(value, this.host)))
        const name = s.name ? text(this.now(s.name)) : 'Unnamed'
        // `*=` inside .pseudopc would need both addresses: KickAssembler
        // sets the real one.
        this.segment.begin(start, name, s.virtual, late)
        return undefined
      }
      case 'memblock':
        this.segment.begin(
          this.segment.open().end,
          text(this.now(s.name)),
          false,
          this.segment.open().late,
        )
        return undefined
      case 'data':
        this.star = this.pc
        try {
          for (const e of s.values) this.data(e, s.size)
        } finally {
          this.star = undefined
        }
        break
      case 'text': {
        const v = this.now(s.value)
        if (v !== UNKNOWN)
          this.emit(...[...text(v)].map((ch) => this.host.char(ch)))
        break
      }
      case 'fill':
        this.star = this.pc
        try {
          this.fill(s)
        } finally {
          this.star = undefined
        }
        break
      case 'symbol':
        this.declare(s)
        return undefined
      case 'enum': {
        let next = 0
        for (const item of s.items) {
          const v = item.value ? this.number_(item.value) : next
          this.at(item.pos, () =>
            this.define(this.scope, item.name, 'const', v, false, item.pos),
          )
          // Values given outright don't affect the count: {a, b=9, c} has c=1
          if (!item.value) next++
        }
        return undefined
      }
      case 'eval':
        this.value(s.value)
        return undefined
      case 'if': {
        const test = this.now(s.test)
        if (test === UNKNOWN) return undefined
        const taken = this.truth(test, s.test.pos) ? s.yes : s.no
        return taken && this.branch(taken, s.id)
      }
      case 'for':
      case 'while':
        return this.loop(s)
      case 'return':
        if (!this.inFunction)
          throw new AsmError('.return only works in a .function')
        return new Returned(s.value ? this.value(s.value) : null)
      case 'print':
        this.output.push(text(this.value(s.value)))
        return undefined
      case 'error': {
        const test = s.test ? this.value(s.test) : true
        if (test === UNKNOWN || !this.truth(test, s.pos)) return undefined
        throw new AsmError(text(this.value(s.value)), s.pos)
      }
      case 'assert': {
        const left = this.value(s.left)
        const right = this.value(s.right)
        if (left === UNKNOWN || right === UNKNOWN) return undefined
        if (text(left) !== text(right))
          throw new AsmError(
            `${text(this.value(s.name))}: ${text(left)} is not ${text(right)}`,
            s.pos,
          )
        return undefined
      }
      case 'asserterror': {
        const reported = this.diagnostics.length
        const { found, asserted } = this.early
        const known = found.length
        try {
          this.value(s.value)
        } catch (e) {
          if (!(e instanceof AsmError) || e instanceof RangeStop) throw e
          return undefined
        }
        if (this.diagnostics.length > reported) {
          this.diagnostics.length = reported
          return undefined
        }
        if (found.length > known) {
          found.length = known
          asserted.add(s.pos)
        }
        if (this.number > 1 && !asserted.has(s.pos))
          throw new AsmError(
            `${text(this.value(s.name))}: this should be an error, but isn't`,
          )
        return undefined
      }
      case 'align': {
        const n = this.number_(s.value, true)
        if (n === UNKNOWN) return undefined
        if (n < 1) throw new AsmError('.align needs a number above 0')
        while (this.pc % n !== 0) this.emit(0)
        break
      }
      case 'pseudopc': {
        if (this.inPseudopc)
          throw new AsmError('.pseudopc can’t go inside another one', s.pos)
        const { value: to, late } = this.lately(s.value)
        if (late) this.late = true
        const block = this.segment.open()
        const outer = this.shift
        const outerLate = this.shiftLate
        this.shiftLate = late
        if (to !== UNKNOWN)
          this.shift =
            this.at(s.value.pos, () => num(to, this.host)) - block.end
        this.inPseudopc = true
        try {
          // Only the address changes: names inside are seen outside too.
          if (s.body.k === 'block') this.body(s.body.body)
          else this.run_(s.body)
        } finally {
          this.inPseudopc = false
          this.shift = outer
          this.shiftLate = outerLate
        }
        return undefined
      }
      case 'namespace': {
        const scope = this.namespace(s, this.scope)
        this.within(scope, () => this.body(s.body))
        return undefined
      }
      case 'filenamespace':
        this.scope = this.namespace(s, this.scope)
        return undefined
      case 'zp':
        return this.body(s.body)
      case 'segmentdef':
        this.defineSegment(s.name, s.params)
        return undefined
      case 'segment': {
        if (s.params) this.defineSegment(s.name, s.params)
        const seg = this.segments.get(s.name)
        if (!seg) throw new AsmError(`There is no segment '${s.name}'`, s.pos)
        this.segment = seg
        if (s.block) {
          const name = text(this.value(s.block))
          if (seg.current)
            seg.begin(seg.current.end, name, false, seg.current.late)
          else seg.open().name = name
        }
        return undefined
      }
      case 'segmentout':
        this.segmentOut(s.params)
        break
      case 'outfile':
        this.outFiles.push({ params: s.params, pos: s.pos, scope: this.scope })
        return undefined
      case 'disk':
        this.outFiles.push({
          params: s.params,
          disk: s.files,
          pos: s.pos,
          scope: this.scope,
        })
        return undefined
      case 'encoding': {
        const name = this.string(s.name)
        const found = ENCODINGS.find((e) => e === name)
        if (!found)
          throw new AsmError(
            `There is no encoding '${name}' (try ${ENCODINGS.join(', ')})`,
            s.name.pos,
          )
        this.encoding = found
        return undefined
      }
      case 'cpu': {
        if (!Object.hasOwn(CPUS, s.name))
          throw new AsmError(
            `There is no CPU '${s.name}' (try ${Object.keys(CPUS).join(', ')})`,
          )
        this.cpu = CPUS[s.name]
        return undefined
      }
      case 'importdata':
        this.importData(s)
        break
      case 'importsource': {
        const name = this.string(s.name)
        const found = this.files.path(name, s.pos.file)
        if (!found) throw cantFind(name)
        const body = this.loadSource(found)
        this.hoist(body, this.scope)
        return this.deeper(() => this.body(body))
      }
      case 'break':
        this.breakNext = true
        return undefined
      case 'unsupported':
        throw new AsmError(`${s.name} isn't supported yet`, s.pos)
    }
    this.mapLine(s, before, from)
    return undefined
  }

  private mapLine({ k, pos }: Stmt, before: Segment['current'], from: number) {
    const block = this.segment.current
    if (!block) return
    const start = block === before ? from : 0
    const length = block.bytes.length - start
    if (length > 0)
      this.lines.push({
        address: block.start + start + this.shift,
        length,
        file: pos.file,
        line: pos.line,
        ...(k === 'instr' && { opcode: block.bytes[start] }),
      })
  }

  private branch(taken: Stmt, id: number): Returned | undefined {
    // Without brackets there's nothing to keep apart from the outside.
    if (taken.k !== 'block') {
      this.pos = taken.pos
      return this.run_(taken)
    }
    return this.inner(taken, this.scope.child(id))
  }

  private loop(
    s: Extract<Stmt, { k: 'for' | 'while' }>,
    runs?: Array<Scope>,
  ): Returned | undefined {
    const outer = this.scope.child(s.id)
    return this.within(outer, () => {
      if (s.k === 'for') for (const init of s.init) this.run_(init)
      for (;;) {
        const test = s.test ? this.now(s.test) : true
        if (test === UNKNOWN) return undefined
        if (!this.truth(test, s.test?.pos ?? s.pos)) return undefined
        // A function has no labels, so nothing needs its scopes afterwards.
        if (!this.inFunction && ++this.runs > MAX_RUNS) this.runaway()
        const scope = this.inFunction
          ? new Scope(outer, undefined)
          : outer.child('run')
        runs?.push(scope)
        const result = this.inner(s.body, scope)
        if (result) return result
        if (s.k === 'for') for (const e of s.step) this.value(e)
      }
    })
  }

  private label(s: Extract<Stmt, { k: 'label' }>) {
    const { label, body } = s
    const value = this.guessing ? UNKNOWN : this.pc
    const late = this.lateHere
    if (label.multi) {
      const list = this.scope.multi.get(label.name) ?? []
      const site = this.site(label.at, label.name, 'label', { value })
      list.push({ kind: 'label', value, late, site })
      this.scope.multi.set(label.name, list)
      return
    }
    const home = label.root ? this.scope.root : this.scope
    const sym = this.define(home, label.name, 'label', value, late, label.at)
    if (!body) return
    this.pos = body.pos
    this.labelled(sym, body, label.name)
  }

  /** Run the statement after a label, giving the label access to what's inside. */
  private labelled(sym: Sym, body: Stmt, name: string) {
    const attach = (scope: Scope) => {
      scope.label = name
      sym.scope = scope
      return scope
    }
    switch (body.k) {
      case 'block':
        this.inner(body, attach(this.scope.child(body.id)))
        return
      case 'if': {
        const test = this.now(body.test)
        if (test === UNKNOWN) return
        const taken = this.truth(test, body.test.pos) ? body.yes : body.no
        if (taken) this.inner(taken, attach(this.scope.child(body.id)))
        return
      }
      case 'for':
      case 'while':
        sym.runs = []
        this.loop(body, sym.runs)
        return
      case 'macro':
      case 'pseudo':
        this.expand(body, this.scope, attach)
        return
      case 'fill': {
        const start = this.pc
        this.run_(body)
        if (body.what !== 'lohifill') return
        const half = (this.pc - start) / 2
        const scope = attach(this.scope.child(body.id))
        this.define(scope, 'lo', 'label', start, sym.late)
        this.define(scope, 'hi', 'label', start + half, sym.late)
        return
      }
      default:
        this.run_(body)
    }
  }

  private declare(s: Extract<Stmt, { k: 'symbol' }>) {
    const { value, late } = this.lately(s.value)
    const home = s.root ? this.scope.root : this.scope
    // A label is a number; anything can go in a .var or .const.
    const v =
      s.what === 'label' && value instanceof CharValue
        ? num(value, this.host)
        : value
    const sym = this.at(s.pos, () =>
      this.define(home, s.name, s.what, v, late, s.at),
    )
    if (s.body) this.labelled(sym, s.body, s.name)
  }

  private expand(
    s: Extract<Stmt, { k: 'macro' | 'pseudo' }>,
    caller: Scope,
    attach?: (scope: Scope) => Scope,
  ) {
    const kind = s.k === 'macro' ? 'macro' : 'pseudocommand'
    const from = s.root ? caller.root : caller
    const found = from.callable(kind, s.name)
    const values =
      s.k === 'macro'
        ? s.args.map((a) => this.lately(a))
        : s.args.map((a) => this.argument(a))
    if (!found) {
      if (
        s.k === 'macro' &&
        this.upstart(
          s.name,
          values.map((v) => v.value),
        )
      )
        return
      // `foo` on its own is more likely a forgotten colon than a pseudocommand
      throw new AsmError(
        kind === 'macro'
          ? `There is no macro '${s.name}'`
          : `'${s.name}' is not an instruction or a pseudocommand${s.args.length ? '' : ' (a label needs a colon)'}`,
        s.pos,
      )
    }
    const { def, scope: parent } = found
    this.used(s.at, found.site)
    if (
      values.length > def.params.length ||
      (kind === 'macro' && values.length < def.params.length)
    )
      throw new AsmError(
        `${def.name} takes ${def.params.length} argument${def.params.length === 1 ? '' : 's'} but this gives ${values.length}`,
        s.pos,
      )
    const scope = caller.child(s.id, parent)
    attach?.(scope)
    def.params.forEach((p, i) => {
      const given = values.at(i)
      scope.symbols.set(p, {
        kind: 'var',
        value:
          i < values.length && given ? given.value : new ArgValue('none', null),
        late: i < values.length && given ? given.late : false,
        site: this.site(def.paramsAt[i], p, 'parameter'),
      })
    })
    this.deeper(() =>
      this.within(scope, () => {
        this.hoist(def.body, scope)
        this.body(def.body)
      }),
    )
    this.pos = s.pos
  }

  private argument(arg: Operand): { value: Value; late: boolean } {
    if (!arg.expr) return { value: new ArgValue('none', null), late: false }
    const { value, late } = this.lately(arg.expr)
    if (value instanceof ArgValue && arg.mode === 'abs') return { value, late }
    return { value: new ArgValue(arg.mode, value), late }
  }

  /** The built-in macros that start a program from BASIC. */
  private upstart(name: string, args: Array<Value>): boolean {
    if (name !== 'BasicUpstart' && name !== 'BasicUpstart2') return false
    if (args.length !== 1) throw new AsmError(`${name} takes one address`)
    const to = args[0] === UNKNOWN ? 0x1000 : num(args[0], this.host)
    if (name === 'BasicUpstart') this.emit(...basicUpstart(to))
    else {
      this.segment.begin(0x0801, 'Basic', false, false)
      this.emit(...basicUpstart(to))
      this.segment.begin(0x080e, 'Basic End', false, false)
    }
    return true
  }

  // --- Code and data -------------------------------------------------------

  private data(e: Expr, size: 1 | 2 | 4) {
    const v = this.value(e)
    const list: Array<Value> = v instanceof ListValue ? v.items : [v]
    for (const item of list) {
      let n =
        item === UNKNOWN
          ? 0
          : this.at(e.pos, () => Math.trunc(num(item, this.host)))
      for (let i = 0; i < size; i++) {
        this.emit(bits('&', n, 0xff))
        n = Math.floor(n / 256)
      }
    }
  }

  private fill(s: Extract<Stmt, { k: 'fill' }>) {
    const count = this.number_(s.count, true)
    if (count === UNKNOWN) return
    const items = s.value.k === 'pattern' ? s.value.items : [s.value]
    const scope = new Scope(this.scope, undefined)
    const i: Sym = { kind: 'var', value: 0, late: false }
    scope.symbols.set('i', i)
    const high: Array<number> = []
    this.within(scope, () => {
      for (let n = 0; n < count; n++) {
        for (const e of items) {
          i.value = n
          if (s.what === 'fillword') this.data(e, 2)
          else if (s.what === 'fill') this.data(e, 1)
          else {
            const v = this.number_(e)
            const whole = v === UNKNOWN ? 0 : Math.trunc(v)
            this.emit(bits('&', whole, 0xff))
            high.push(bits('&', bits('>>', whole, 8), 0xff))
          }
        }
      }
    })
    for (const b of high) this.emit(b)
  }

  private importData(s: Extract<Stmt, { k: 'importdata' }>) {
    const whole = this.file(this.string(s.name))
    const skip = s.what === 'c64' ? 2 : 0
    const offset = s.offset ? this.number_(s.offset, true) : 0
    const length = s.length ? this.number_(s.length, true) : undefined
    if (offset === UNKNOWN || length === UNKNOWN) return
    const from = skip + offset
    const to = length === undefined ? whole.length : from + length
    if (from > whole.length || to > whole.length)
      throw new AsmError(
        `This asks for more than the file has (${whole.length - skip} bytes)`,
      )
    const bytes = whole.subarray(from, to)
    if (s.what === 'text') {
      for (const ch of new TextDecoder().decode(bytes))
        this.emit(this.host.char(ch))
    } else for (const b of bytes) this.emit(b)
  }

  private instruction(s: Extract<Stmt, { k: 'instr' }>) {
    const { arg } = s
    const modes = this.cpu.get(s.name)
    const start = this.pc
    if (!modes) {
      // A pseudocommand may take the name of another CPU's instruction.
      if (this.scope.callable('pseudocommand', s.name)) {
        this.expand(
          {
            k: 'pseudo',
            name: s.name,
            at: { ...s.pos, endCol: s.pos.col + s.name.length },
            root: false,
            args: arg.mode === 'none' ? [] : [arg],
            pos: s.pos,
            id: s.id,
          },
          this.scope,
        )
        return
      }
      throw new AsmError(`'${s.name}' is not an instruction on this CPU`)
    }
    if (arg.label) {
      const sym: Sym = {
        kind: 'label',
        value: start + 1,
        late: this.segment.open().late,
      }
      if (arg.label.multi) {
        sym.site = this.site(arg.label.pos, arg.label.name, 'label', {
          value: start + 1,
        })
        const list = this.scope.multi.get(arg.label.name) ?? []
        this.scope.multi.set(arg.label.name, [...list, sym])
      } else
        this.at(arg.label.pos, () =>
          this.define(
            this.scope,
            arg.label?.name ?? '',
            'label',
            start + 1,
            sym.late,
            arg.label?.pos,
          ),
        )
    }
    if (arg.second && arg.expr) {
      const zp = this.number_(arg.expr)
      const to = this.number_(arg.second)
      const op = modes.zprel
      if (op === undefined)
        throw new AsmError(`${s.name} doesn't take two values`)
      this.emit(
        op,
        zp === UNKNOWN ? 0 : zp,
        this.distance(to, start + 3, arg.second.pos),
      )
      return
    }
    let mode: ArgMode = arg.mode
    let value: Value = null
    let late = false
    if (arg.expr) {
      ;({ value, late } = this.lately(arg.expr))
      if (value instanceof ArgValue) {
        if (mode !== 'abs')
          throw new AsmError(
            "This argument brings its own addressing mode, so it can't have another",
            arg.expr.pos,
          )
        mode = value.mode
        value = value.value
      }
    }
    if (mode === 'none') {
      if (modes.noarg === undefined)
        throw new AsmError(`${s.name} needs a value or an address`)
      this.emit(modes.noarg)
      return
    }
    const pos = arg.expr?.pos ?? s.pos
    const n =
      value === UNKNOWN ? UNKNOWN : this.at(pos, () => num(value, this.host))
    const [chosen, op] = this.choose(s, modes, mode, n, late)
    if (chosen === 'rel') {
      this.emit(op, this.distance(n, start + 2, pos))
      return
    }
    const v = n === UNKNOWN ? 0 : Math.trunc(n)
    if (['abs', 'abx', 'aby', 'ind', 'indx'].includes(chosen))
      this.emit(op, bits('&', v, 0xff), bits('&', bits('>>', v, 8), 0xff))
    else this.emit(op, bits('&', v, 0xff))
  }

  private distance(to: number | typeof UNKNOWN, from: number, pos: Pos) {
    if (to === UNKNOWN) return 0
    const by = to - from
    if (by < -128 || by > 127) {
      const over = by < 0 ? -128 - by : by - 127
      this.report(
        new AsmError(
          `This branch is ${over} byte${over === 1 ? '' : 's'} too far (it reaches -128 to 127, this is ${by}): jmp has no limit`,
          pos,
        ),
      )
      return 0
    }
    return by & 0xff
  }

  /** The real addressing mode: zero page or absolute, relative for branches. */
  private choose(
    s: Extract<Stmt, { k: 'instr' }>,
    modes: Partial<Record<Mode, number>>,
    mode: ArgMode,
    n: number | typeof UNKNOWN,
    late: boolean,
  ): [Mode, number] {
    const forced = EXTENSIONS[s.ext]
    if (s.ext && !forced)
      throw new AsmError(`There is no extension '.${s.ext}'`)
    const pick = (...order: Array<Mode>): [Mode, number] => {
      for (const m of order) {
        const op = modes[m]
        if (op !== undefined) return [m, op]
      }
      throw new AsmError(
        `${s.name} can't be used with ${MODE_NAMES[mode]}`,
        s.pos,
      )
    }
    if (forced && forced !== 'zero' && forced !== 'wide') return pick(forced)
    if (modes.rel !== undefined && mode === 'abs') return pick('rel')
    const small =
      forced === 'zero' ||
      (forced !== 'wide' &&
        !late &&
        n !== UNKNOWN &&
        Math.trunc(n) >= 0 &&
        Math.trunc(n) <= 0xff)
    const pair = (zp: Mode, abs: Mode) =>
      small ? pick(zp, abs) : pick(abs, zp)
    switch (mode) {
      case 'abs':
        return pair('zp', 'abs')
      case 'abx':
        return pair('zpx', 'abx')
      case 'aby':
        return pair('zpy', 'aby')
      case 'ind':
        return pick('ind', 'izp')
      case 'izx':
        return pick('izx', 'indx')
      case 'izy':
        return pick('izy')
      default:
        return pick('imm')
    }
  }

  // --- Segments ------------------------------------------------------------

  private intermediate(
    params: Array<Param>,
    other: (p: Param, value: () => Value) => boolean,
  ): Intermediate {
    const out = intermediate()
    let modifier: string | undefined
    let upstart: number | undefined
    for (const p of params) {
      const value = () => (p.value ? this.value(p.value) : true)
      const names = () =>
        text(value())
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean)
      const number = () => {
        const v = value()
        return v === UNKNOWN ? 0 : this.at(p.pos, () => num(v, this.host))
      }
      switch (p.name) {
        case 'segments':
          out.segments = names()
          break
        case 'prgFiles':
          out.prgFiles = names()
          break
        case 'sidFiles':
          out.sidFiles = names()
          break
        case 'min':
          out.min = number()
          break
        case 'max':
          out.max = number()
          break
        case 'fill':
          out.fill = value() === true
          break
        case 'fillByte':
          out.fillByte = number()
          break
        case 'allowOverlap':
          out.allowOverlap = value() === true
          break
        case 'modify':
          modifier = text(value())
          break
        case '_start':
        case 'marg1':
          upstart = number()
          break
        case 'hide':
        case 'dest':
          other(p, value)
          break
        default:
          if (!other(p, value))
            throw new AsmError(`There is no setting '${p.name}'`, p.pos)
      }
    }
    if (modifier !== undefined) {
      if (modifier !== 'BasicUpstart')
        throw new AsmError(`The modifier '${modifier}' isn't supported yet`)
      out.upstart = upstart ?? 0
    }
    return out
  }

  private defineSegment(name: string, params: Array<Param>) {
    if (this.segments.has(name) && name !== 'Default')
      throw new AsmError(`Segment '${name}' is already defined`)
    let start = 0
    let late = false
    let align = 1
    let virtual = false
    const out: { outPrg?: string; outBin?: string } = {}
    let after: string | undefined
    if (this.number === 1)
      for (const p of params) if (p.value) this.now(p.value)
    const settings = this.intermediate(params, (p, value) => {
      switch (p.name) {
        case 'start': {
          const at = p.value && this.lately(p.value)
          if (at) {
            late = at.late
            if (at.value !== UNKNOWN) start = num(at.value, this.host)
          }
          return true
        }
        case 'startAfter':
          after = text(value())
          return true
        case 'align':
          align = num(value(), this.host)
          return true
        case 'virtual':
          virtual = value() === true
          return true
        case 'outPrg':
        case 'outBin':
          out[p.name] = text(value())
          return true
      }
      return false
    })
    if (after !== undefined) {
      // Where that segment ends is only known once a pass is done.
      const seg = (this.last?.segments ?? this.segments).get(after)
      if (!seg && this.last)
        throw new AsmError(`There is no segment '${after}'`)
      start = seg ? (seg.current?.end ?? seg.options.start) : 0
      late = true
      start = Math.ceil(start / align) * align
    }
    this.segments.set(
      name,
      new Segment(name, { ...settings, ...out, start, late, virtual }),
    )
  }

  private segmentOut(params: Array<Param>) {
    this.usesSegmentOut = true
    const settings = this.intermediate(params, () => false)
    if (!this.last) return
    // The segment may not be finished yet, so take it from the last pass.
    const memory = flatten(
      this.last.gather(settings, (s) => s),
      settings,
      '.segmentout',
    )
    if (memory) for (const b of memory.bytes) this.emit(b)
  }
}

/** Stops the whole pass, not just one statement. */
class RangeStop extends AsmError {}

const SCRIPT = new Set<Stmt['k']>([
  'symbol',
  'enum',
  'eval',
  'if',
  'for',
  'while',
  'return',
  'print',
  'error',
  'assert',
  'block',
  'nothing',
])

const EXTENSIONS: Record<string, Mode | 'zero' | 'wide' | undefined> = {
  a: 'wide',
  abs: 'wide',
  z: 'zero',
  zp: 'zero',
  im: 'imm',
  imm: 'imm',
  zx: 'zpx',
  zpx: 'zpx',
  zy: 'zpy',
  zpy: 'zpy',
  izx: 'izx',
  izpx: 'izx',
  izy: 'izy',
  izpy: 'izy',
  ax: 'abx',
  absx: 'abx',
  ay: 'aby',
  absy: 'aby',
  i: 'ind',
  ind: 'ind',
  r: 'rel',
  rel: 'rel',
}

const MODE_NAMES: Record<ArgMode, string> = {
  none: 'no argument',
  imm: 'a # value',
  abs: 'an address',
  abx: 'an address,x',
  aby: 'an address,y',
  ind: '(an address)',
  izx: '(an address,x)',
  izy: '(an address),y',
}

const intermediate = (): Intermediate => ({
  segments: [],
  prgFiles: [],
  sidFiles: [],
  fill: false,
  fillByte: 0,
  allowOverlap: false,
})

function exprPath(e: Expr): string {
  if (e.k === 'id') return e.name
  if (e.k === 'field') return `${exprPath(e.object)}.${e.name}`
  if (e.k === 'index') return `${exprPath(e.object)}[…]`
  return '…'
}

function namespaceName(scope: Scope): string {
  const names: Array<string> = []
  for (let s: Scope | undefined = scope; s; s = s.parent)
    if (s.callables && s.label) names.unshift(s.label)
  return names.length ? names.join('.') : '<RootNS>'
}
