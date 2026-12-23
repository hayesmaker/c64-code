/** Public types of the assembler. Nothing here depends on a browser. */

export type Severity = 'error' | 'warning'

/** A place in a source file. Lines and columns count from 1. */
export interface Pos {
  file: string
  line: number
  col: number
  /** Column after the last character. */
  endCol: number
}

export interface Diagnostic extends Pos {
  severity: Severity
  message: string
  /** The file that can't be found, when that's the problem. */
  missing?: string
  /** The program it was found in, when that isn't the main one. */
  program?: string
}

export interface MemoryBlock {
  segment: string
  name: string
  start: number
  bytes: Uint8Array
  virtual: boolean
}

export interface OutputFile {
  name: string
  bytes: Uint8Array
}

export interface AsmSymbol {
  /** Full name, with scopes: `clearScreen.loop` */
  name: string
  kind: 'label' | 'const' | 'var'
  value: number
}

/** Where a name comes from. Its place is that of the name itself. */
export interface Definition extends Pos {
  name: string
  kind:
    | 'label'
    | 'const'
    | 'var'
    | 'function'
    | 'macro'
    | 'pseudocommand'
    | 'struct'
    | 'namespace'
    | 'parameter'
  /** For labels and constants with one value throughout. */
  value?: number | string | boolean
  /** Of functions, macros and pseudocommands; the fields of a struct. */
  params?: Array<string>
}

/** A name being used. */
export interface Reference extends Pos {
  /** Index in `definitions`. */
  to: number
}

/** Bytes that one source line produced, at their run-time address. */
export interface LineSpan {
  address: number
  length: number
  file: string
  line: number
  /** First byte, if it's an instruction. */
  opcode?: number
}

export interface AssembleOptions {
  /** Path of the main source file, as `readFile` knows it. */
  main: string
  readFile: (path: string) => Uint8Array | undefined
  /** Preprocessor symbols, like KickAssembler's -define. */
  defines?: Array<string>
  /** Folders searched after the source file's own, like -libdir. */
  libDirs?: Array<string>
  /** What `cmdLineVars` holds, like KickAssembler's :NAME=value. */
  vars?: Record<string, string>
}

export interface AssembleResult {
  ok: boolean
  diagnostics: Array<Diagnostic>
  /** The Default segment as a PRG (load address first); null when empty. */
  prg: Uint8Array | null
  /** Files made by .file and by segments with outPrg / outBin. */
  files: Array<OutputFile>
  blocks: Array<MemoryBlock>
  symbols: Array<AsmSymbol>
  /** Every name defined in code that was assembled, and where each is used. */
  definitions: Array<Definition>
  references: Array<Reference>
  lines: Array<LineSpan>
  breakpoints: Array<number>
  /** What .print wrote. */
  output: Array<string>
  passes: number
}

export class AsmError extends Error {
  constructor(
    message: string,
    readonly pos?: Pos,
    /** The file that can't be found. */
    readonly missing?: string,
  ) {
    super(message)
    this.name = 'AsmError'
  }
}

export const cantFind = (name: string, pos?: Pos) =>
  new AsmError(`Can't find the file "${name}"`, pos, name)
