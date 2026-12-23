import { AsmError } from './types'
import type { ArgMode } from './ast'

/** A value that isn't known yet: a label further down, on an early pass. */
export const UNKNOWN = Symbol('unknown')

export class CharValue {
  constructor(readonly ch: string) {}
}

export class ArgValue {
  constructor(
    readonly mode: ArgMode,
    readonly value: Value,
  ) {}
}

export class ListValue {
  locked = false
  constructor(readonly items: Array<Value> = []) {}
}

export class HashValue {
  locked = false
  readonly map = new Map<string, { key: Value; value: Value }>()
}

export class StructValue {
  constructor(
    readonly type: string,
    readonly fields: Map<string, Value>,
  ) {}
}

export class VectorValue {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {}
}

/** 4 × 4, by rows. */
export class MatrixValue {
  constructor(readonly m: Array<number> = identity()) {}
}

export class BinaryValue {
  constructor(
    readonly bytes: Uint8Array,
    readonly parts: Map<string, { offset: number; size: number }>,
  ) {}
}

export class SidValue {
  constructor(
    readonly info: Record<string, number | string>,
    readonly data: Uint8Array,
  ) {}
}

export type Value =
  | number
  | string
  | boolean
  | null
  | typeof UNKNOWN
  | CharValue
  | ArgValue
  | ListValue
  | HashValue
  | StructValue
  | VectorValue
  | MatrixValue
  | BinaryValue
  | SidValue

export function identity(): Array<number> {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

export function multiply(a: MatrixValue, b: MatrixValue): MatrixValue {
  const m = Array.from({ length: 16 }, (_, i) => {
    const row = i >> 2
    const col = i & 3
    let sum = 0
    for (let k = 0; k < 4; k++) sum += a.m[row * 4 + k] * b.m[k * 4 + col]
    return sum
  })
  return new MatrixValue(m)
}

export function transform(a: MatrixValue, v: VectorValue): VectorValue {
  const at = (r: number) =>
    a.m[r * 4] * v.x +
    a.m[r * 4 + 1] * v.y +
    a.m[r * 4 + 2] * v.z +
    a.m[r * 4 + 3]
  const w = at(3) || 1
  return new VectorValue(at(0) / w, at(1) / w, at(2) / w)
}

export function typeName(v: Value): string {
  if (v === null) return 'null'
  if (v === UNKNOWN) return 'an unknown value'
  if (typeof v === 'number') return 'a number'
  if (typeof v === 'string') return 'a string'
  if (typeof v === 'boolean') return 'true or false'
  if (v instanceof CharValue) return 'a character'
  if (v instanceof ArgValue) return 'a command argument'
  if (v instanceof ListValue) return 'a List'
  if (v instanceof HashValue) return 'a Hashtable'
  if (v instanceof StructValue) return `a ${v.type}`
  if (v instanceof VectorValue) return 'a Vector'
  if (v instanceof MatrixValue) return 'a Matrix'
  if (v instanceof BinaryValue) return 'a binary file'
  return 'a SID file'
}

/** Numbers print as KickAssembler shows them: whole ones plain, others as Java doubles. */
export function numberText(n: number): string {
  return Number.isInteger(n) && Math.abs(n) <= 0x7fffffff
    ? String(n)
    : doubleText(n)
}

function doubleText(n: number): string {
  if (Number.isNaN(n)) return 'NaN'
  if (!Number.isFinite(n)) return n > 0 ? 'Infinity' : '-Infinity'
  const size = Math.abs(n)
  if (n !== 0 && (size >= 1e7 || size < 1e-3)) {
    const [digits, exp] = n.toExponential().split('e')
    return `${digits.includes('.') ? digits : `${digits}.0`}E${Number(exp)}`
  }
  return Number.isInteger(n) ? `${n}.0` : String(n)
}

export function text(v: Value): string {
  if (v === null) return 'Null'
  if (v === UNKNOWN) return '<<Invalid>>'
  if (typeof v === 'number') return numberText(v)
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return String(v)
  if (v instanceof CharValue) return v.ch
  if (v instanceof ListValue) return `[${v.items.map(text).join(',')}]`
  if (v instanceof VectorValue)
    return `(${[v.x, v.y, v.z].map(doubleText).join(',')})`
  if (v instanceof StructValue)
    return `${v.type}{${[...v.fields].map(([k, x]) => `${k}=${text(x)}`).join(',')}}`
  if (v instanceof HashValue)
    return `[${[...v.map.values()].map((e) => `${text(e.key)}=${text(e.value)}`).join(',')}]`
  return `<<${typeName(v)}>>`
}

/** Look up fields of a SID file (PSID / RSID, big-endian header). */
export function parseSid(bytes: Uint8Array): SidValue {
  const magic = String.fromCharCode(...bytes.slice(0, 4))
  if (magic !== 'PSID' && magic !== 'RSID')
    throw new AsmError('This is not a SID file')
  const word = (at: number) => (bytes[at] << 8) | bytes[at + 1]
  const string = (at: number) =>
    String.fromCharCode(...bytes.slice(at, at + 32)).replace(/\0.*$/s, '')
  const offset = word(6)
  let location = word(8)
  let from = offset
  if (location === 0) {
    location = bytes[offset] | (bytes[offset + 1] << 8)
    from += 2
  }
  const data = bytes.slice(from)
  const version = word(4)
  return new SidValue(
    {
      header: magic,
      version,
      location,
      init: word(10) || location,
      play: word(12),
      songs: word(14),
      startSong: word(16),
      speed: word(18) * 65536 + word(20),
      name: string(22),
      author: string(54),
      copyright: string(86),
      flags: version > 1 ? word(118) : 0,
      startpage: version > 1 ? bytes[120] : 0,
      pagelength: version > 1 ? bytes[121] : 0,
      size: data.length,
    },
    data,
  )
}
