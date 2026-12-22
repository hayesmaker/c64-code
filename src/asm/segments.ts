import { AsmError } from './types'

/** Bytes assembled from one starting address on. */
export class Block {
  readonly bytes: Array<number> = []
  constructor(
    public start: number,
    public name: string,
    readonly virtual: boolean,
    /** Its address rests on something further down (see Sym.late). */
    readonly late: boolean,
  ) {}
  get end(): number {
    return this.start + this.bytes.length
  }
}

/** Settings shared by segments, .file and .segmentout. */
export interface Intermediate {
  segments: Array<string>
  prgFiles: Array<string>
  sidFiles: Array<string>
  min?: number
  max?: number
  fill: boolean
  fillByte: number
  allowOverlap: boolean
  /** Address for the BasicUpstart modifier. */
  upstart?: number
}

export class Segment {
  readonly blocks: Array<Block> = []
  current: Block | undefined
  constructor(
    readonly name: string,
    readonly options: Intermediate & {
      start: number
      late: boolean
      virtual: boolean
      outPrg?: string
      outBin?: string
    },
  ) {}

  /** The block code goes to; the default one if none has been started. */
  open(): Block {
    if (!this.current) {
      const { start, virtual, late } = this.options
      this.current = new Block(start, this.name, virtual, late)
      this.blocks.push(this.current)
    }
    return this.current
  }

  begin(start: number, name: string, virtual: boolean, late: boolean): Block {
    this.current = new Block(start, name, virtual || this.options.virtual, late)
    this.blocks.push(this.current)
    return this.current
  }
}

export interface Piece {
  start: number
  name: string
  bytes: ArrayLike<number>
}

const hex = (n: number) => `$${n.toString(16).padStart(4, '0')}`

/** Memory from the lowest address used to the highest, with gaps filled. */
export function flatten(
  pieces: Array<Piece>,
  options: Partial<Intermediate> = {},
  where = 'Default',
): { start: number; bytes: Uint8Array } | undefined {
  const used = pieces.filter((p) => p.bytes.length > 0)
  if (!options.allowOverlap) checkOverlap(used, where)
  const { min, max } = options
  for (const p of used) {
    const end = p.start + p.bytes.length - 1
    if (
      (min !== undefined && p.start < min) ||
      (max !== undefined && end > max)
    )
      throw new AsmError(
        `'${p.name}' (${hex(p.start)}-${hex(end)}) is outside ${where}'s range, ${hex(min ?? 0)}-${hex(max ?? 0xffff)}`,
      )
  }
  const filled = options.fill && min !== undefined && max !== undefined
  if (!used.length && !filled) return undefined
  const start = filled ? min : Math.min(...used.map((p) => p.start))
  const end = filled
    ? max + 1
    : Math.max(...used.map((p) => p.start + p.bytes.length))
  const bytes = new Uint8Array(end - start).fill(
    filled ? (options.fillByte ?? 0) : 0,
  )
  for (const p of used) bytes.set(p.bytes, p.start - start)
  return { start, bytes }
}

function checkOverlap(pieces: Array<Piece>, where: string) {
  const sorted = [...pieces].sort((a, b) => a.start - b.start)
  sorted.slice(1).forEach((b, i) => {
    const a = sorted[i]
    if (b.start < a.start + a.bytes.length)
      throw new AsmError(
        `In segment ${where}, '${b.name}' (${range(b)}) overlaps '${a.name}' (${range(a)})`,
      )
  })
}

const range = (p: Piece) =>
  `${hex(p.start)}-${hex(p.start + p.bytes.length - 1)}`

/** `10 SYS address`, from $0801 without the load address. */
export function basicUpstart(address: number): Array<number> {
  const digits = [...String(Math.trunc(address))].map((c) => c.charCodeAt(0))
  const next = 0x0801 + 6 + digits.length
  return [next & 0xff, next >> 8, 10, 0, 0x9e, ...digits, 0, 0, 0]
}

export function withLoadAddress(start: number, bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 2)
  out[0] = start & 0xff
  out[1] = (start >> 8) & 0xff
  out.set(bytes, 2)
  return out
}
