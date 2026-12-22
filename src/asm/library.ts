import { AsmError } from './types'
import { OPCODE_CONSTANTS, OPCODE_SIZES } from './opcodes'
import {
  ArgValue,
  BinaryValue,
  CharValue,
  HashValue,
  ListValue,
  MatrixValue,
  SidValue,
  StructValue,
  UNKNOWN,
  VectorValue,
  identity,
  multiply,
  text,
  transform,
  typeName,
} from './values'
import type { ArgMode } from './ast'
import type { Value } from './values'

const COLOURS = [
  ['BLACK', 0],
  ['WHITE', 1],
  ['RED', 2],
  ['CYAN', 3],
  ['PURPLE', 4],
  ['GREEN', 5],
  ['BLUE', 6],
  ['YELLOW', 7],
  ['ORANGE', 8],
  ['BROWN', 9],
  ['LIGHT_RED', 10],
  ['DARK_GRAY', 11],
  ['DARK_GREY', 11],
  ['GRAY', 12],
  ['GREY', 12],
  ['LIGHT_GREEN', 13],
  ['LIGHT_BLUE', 14],
  ['LIGHT_GRAY', 15],
  ['LIGHT_GREY', 15],
] as const

/** AT_ constants are plain strings to scripts; they only get compared. */
const ARG_TYPES: Record<string, ArgMode> = {
  AT_ABSOLUTE: 'abs',
  AT_ABSOLUTEX: 'abx',
  AT_ABSOLUTEY: 'aby',
  AT_IMMEDIATE: 'imm',
  AT_INDIRECT: 'ind',
  AT_IZEROPAGEX: 'izx',
  AT_IZEROPAGEY: 'izy',
  AT_NONE: 'none',
}

export const CONSTANTS: ReadonlyMap<string, Value> = new Map<string, Value>([
  ['true', true],
  ['false', false],
  ['null', null],
  ['PI', Math.PI],
  ['E', Math.E],
  ...COLOURS,
  ['BF_C64FILE', 'C64FILE'],
  [
    'BF_KOALA',
    'C64FILE, Bitmap=$0000, ScreenRam=$1f40, ColorRam=$2328, BackgroundColor = $2710',
  ],
  ['BF_FLI', 'C64FILE, ColorRam=$0000, ScreenRam=$0400, Bitmap=$2400'],
  ['BF_DOODLE', 'C64FILE, ColorRam=$0000,Bitmap=$0400'],
  ['BF_BITMAP_SINGLECOLOR', 'C64FILE, Bitmap=$0000, ScreenRam=$2000'],
  ...OPCODE_CONSTANTS,
  ...Object.entries(ARG_TYPES),
])

/** What a script function can ask of the assembler. */
export interface Host {
  /** A character's byte in the current encoding. */
  char: (ch: string) => number
  load: (name: string) => Uint8Array
  random: () => number
}

export function num(v: Value, host: Host): number {
  if (typeof v === 'number') return v
  if (v instanceof CharValue) return host.char(v.ch)
  if (typeof v === 'boolean' || typeof v !== 'object' || v === null)
    throw new AsmError(`Expected a number but this is ${typeName(v)}`)
  throw new AsmError(`Expected a number but this is ${typeName(v)}`)
}

const LONG_MAX = 2n ** 63n

/** Java's (long) cast: drop the fraction, stop at the ends of the range. */
function long(n: number): bigint {
  if (Number.isNaN(n)) return 0n
  if (n >= 2 ** 63) return LONG_MAX - 1n
  if (n <= -(2 ** 63)) return -LONG_MAX
  return BigInt(Math.trunc(n))
}

/** Bitwise sums on 64-bit integers, as KickAssembler does them. */
export function bits(op: string, a: number, b: number): number {
  // Nearly always both fit in 32 bits, which is far quicker.
  if ((a | 0) === a && (b | 0) === b) {
    if (op === '&') return a & b
    if (op === '|') return a | b
    if (op === '^') return a ^ b
    if (op === '>>' && b >= 0 && b < 32) return a >> b
  }
  const x = long(a)
  const y = long(b)
  switch (op) {
    case '&':
      return Number(x & y)
    case '|':
      return Number(x | y)
    case '^':
      return Number(x ^ y)
    case '<<':
      return Number(BigInt.asIntN(64, x << (y & 63n)))
    default:
      return Number(x >> (y & 63n))
  }
}

const radix = (n: number, base: number, size: number, fill = '0') => {
  let v = long(n)
  if (v < 0n && base !== 10) v = BigInt.asUintN(64, v)
  return v.toString(base).padStart(size, fill)
}

/** Round half to even, as Java's IEEEremainder does. */
function ieeeRemainder(x: number, y: number): number {
  const q = x / y
  let n = Math.round(q)
  if (Math.abs(q - Math.trunc(q)) === 0.5 && n % 2 !== 0) n--
  return x - n * y
}

const MATHS: Record<string, (...n: Array<number>) => number> = {
  abs: Math.abs,
  acos: Math.acos,
  asin: Math.asin,
  atan: Math.atan,
  atan2: Math.atan2,
  cbrt: Math.cbrt,
  ceil: Math.ceil,
  cos: Math.cos,
  cosh: Math.cosh,
  exp: Math.exp,
  expm1: Math.expm1,
  floor: Math.floor,
  hypot: Math.hypot,
  IEEEremainder: ieeeRemainder,
  log: Math.log,
  log10: Math.log10,
  log1p: Math.log1p,
  max: Math.max,
  min: Math.min,
  mod: (a, b) => {
    if (Math.trunc(b) === 0) throw new AsmError("mod can't divide by zero")
    return Math.trunc(a) % Math.trunc(b)
  },
  pow: Math.pow,
  round: Math.round,
  signum: Math.sign,
  sin: Math.sin,
  sinh: Math.sinh,
  sqrt: Math.sqrt,
  tan: Math.tan,
  tanh: Math.tanh,
  toDegrees: (r) => r * 57.29577951308232,
  toRadians: (d) => d * 0.017453292519943295,
}

type Builtin = [
  min: number,
  max: number,
  /** Values left out are undefined, down to `min`. */
  run: (args: Array<Value>, host: Host) => Value,
]

const toText =
  (base: number, fill = '0') =>
  (args: Array<Value>, host: Host) =>
    radix(num(args[0], host), base, args[1] ? num(args[1], host) : 0, fill)

export const BUILTINS: ReadonlyMap<string, Builtin> = new Map<string, Builtin>([
  ...Object.entries(MATHS).map(([name, run]): [string, Builtin] => [
    name,
    [
      run.length,
      run.length,
      (args, host) => run(...args.map((a) => num(a, host))),
    ],
  ]),
  // hypot, max and min have no fixed length in JavaScript
  ...(['hypot', 'max', 'min'] as const).map((name): [string, Builtin] => [
    name,
    [2, 2, ([a, b], host) => MATHS[name](num(a, host), num(b, host))],
  ]),
  ['random', [0, 0, (_, host) => host.random()]],
  ['toHexString', [1, 2, toText(16)]],
  ['toBinaryString', [1, 2, toText(2)]],
  ['toOctalString', [1, 2, toText(8)]],
  ['toIntString', [1, 2, toText(10, ' ')]],
  [
    'List',
    [
      0,
      1,
      (args, host) =>
        new ListValue(
          args.length ? new Array<Value>(num(args[0], host)).fill(null) : [],
        ),
    ],
  ],
  ['Hashtable', [0, 0, () => new HashValue()]],
  [
    'Vector',
    [
      3,
      3,
      ([x, y, z], host) =>
        new VectorValue(num(x, host), num(y, host), num(z, host)),
    ],
  ],
  ['Matrix', [0, 0, () => new MatrixValue()]],
  [
    'RotationMatrix',
    [
      3,
      3,
      (args, host) => {
        const [ax, ay, az] = args.map((a) => num(a, host))
        const [sx, cx] = [Math.sin(ax), Math.cos(ax)]
        const [sy, cy] = [Math.sin(ay), Math.cos(ay)]
        const [sz, cz] = [Math.sin(az), Math.cos(az)]
        const x = new MatrixValue([
          1,
          0,
          0,
          0,
          0,
          cx,
          -sx,
          0,
          0,
          sx,
          cx,
          0,
          0,
          0,
          0,
          1,
        ])
        const y = new MatrixValue([
          cy,
          0,
          sy,
          0,
          0,
          1,
          0,
          0,
          -sy,
          0,
          cy,
          0,
          0,
          0,
          0,
          1,
        ])
        const z = new MatrixValue([
          cz,
          -sz,
          0,
          0,
          sz,
          cz,
          0,
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
        ])
        return multiply(z, multiply(y, x))
      },
    ],
  ],
  [
    'ScaleMatrix',
    [
      3,
      3,
      (args, host) => {
        const m = identity()
        args.forEach((a, i) => (m[i * 5] = num(a, host)))
        return new MatrixValue(m)
      },
    ],
  ],
  [
    'MoveMatrix',
    [
      3,
      3,
      (args, host) => {
        const m = identity()
        args.forEach((a, i) => (m[i * 4 + 3] = num(a, host)))
        return new MatrixValue(m)
      },
    ],
  ],
  [
    'PerspectiveMatrix',
    [
      1,
      1,
      ([d], host) => {
        const m = identity()
        m[14] = 1 / num(d, host)
        m[15] = 0
        return new MatrixValue(m)
      },
    ],
  ],
  [
    'CmdArgument',
    [
      2,
      2,
      ([type, value]) => {
        if (typeof type !== 'string')
          throw new AsmError('CmdArgument starts with an AT_ constant')
        return new ArgValue(type as ArgMode, value)
      },
    ],
  ],
  [
    'asmCommandSize',
    [
      1,
      1,
      ([op], host) => {
        const size = OPCODE_SIZES.get(num(op, host))
        if (size === undefined) throw new AsmError('This is not an opcode')
        return size
      },
    ],
  ],
  [
    'LoadBinary',
    [
      1,
      2,
      (args, host) => {
        const bytes = host.load(string(args[0]))
        return new BinaryValue(
          bytes,
          args.length < 2
            ? new Map<string, { offset: number; size: number }>()
            : binaryParts(string(args[1]), bytes.length),
        )
      },
    ],
  ],
])

function string(v: Value): string {
  if (typeof v !== 'string')
    throw new AsmError(`Expected a string but this is ${typeName(v)}`)
  return v
}

/** "Music=$0,Sprites=$1000" → parts running to the start of the next. */
export function binaryParts(template: string, length: number) {
  const parts = new Map<string, { offset: number; size: number }>()
  const list = template
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const c64 = list[0] === 'C64FILE'
  if (c64) list.shift()
  const base = c64 ? 2 : 0
  const starts = list.map((p) => {
    const m = /^(\w+)\s*=\s*(\$[0-9a-f]+|\d+)$/i.exec(p)
    if (!m) throw new AsmError(`'${p}' is not a name=offset pair`)
    const at = m[2].startsWith('$') ? parseInt(m[2].slice(1), 16) : Number(m[2])
    return { name: m[1], at: at + base }
  })
  parts.set('', { offset: base, size: length - base })
  starts.forEach(({ name, at }, i) => {
    parts.set(name, { offset: at, size: (starts.at(i + 1)?.at ?? length) - at })
  })
  return parts
}

export function same(a: Value, b: Value, host: Host): boolean {
  if (a instanceof CharValue && b instanceof CharValue) return a.ch === b.ch
  if (a instanceof CharValue && typeof b === 'string') return a.ch === b
  if (typeof a === 'string' && b instanceof CharValue) return a === b.ch
  if (
    (typeof a === 'number' || a instanceof CharValue) &&
    (typeof b === 'number' || b instanceof CharValue)
  )
    return num(a, host) === num(b, host)
  return a === b
}

const hashKey = (v: Value) => text(v)

/** `value.name(args)`. */
export function callMethod(
  self: Value,
  name: string,
  args: Array<Value>,
  host: Host,
): Value {
  const n = (i: number) => num(args[i], host)
  if (name === 'string' && args.length === 0) return text(self)
  if (name === 'number' && args.length === 0) return num(self, host)
  if (self === UNKNOWN) return UNKNOWN
  if (typeof self === 'string') {
    switch (name) {
      case 'size':
        return self.length
      case 'charAt': {
        const ch = self.charAt(n(0))
        if (!ch)
          throw new AsmError(`There is no character ${n(0)} in this string`)
        return new CharValue(ch)
      }
      case 'substring':
        return self.substring(n(0), args.length > 1 ? n(1) : undefined)
      case 'asNumber': {
        const base = args.length ? n(0) : 10
        const v = base === 10 ? Number(self) : parseInt(self, base)
        if (Number.isNaN(v)) throw new AsmError(`"${self}" is not a number`)
        return v
      }
      case 'asBoolean':
        return self.toLowerCase() === 'true'
      case 'toLowerCase':
        return self.toLowerCase()
      case 'toUpperCase':
        return self.toUpperCase()
    }
  }
  if (self instanceof ArgValue) {
    if (name === 'getType') return self.mode
    if (name === 'getValue') return self.value
  }
  if (self instanceof ListValue) {
    const items = self.items
    const at = (i: number) => {
      const index = Math.trunc(n(i))
      if (index < 0 || index >= items.length)
        throw new AsmError(
          `There is no item ${index}: the list has ${items.length} (0 to ${items.length - 1})`,
        )
      return index
    }
    const change = () => {
      if (self.locked)
        throw new AsmError("This list is locked and can't change")
    }
    switch (name) {
      case 'get':
        return items[at(0)]
      case 'set':
        change()
        items[at(0)] = args[1]
        return self
      case 'add':
        change()
        items.push(...args)
        return self
      case 'addAll':
        change()
        if (!(args[0] instanceof ListValue))
          throw new AsmError('addAll needs a List')
        items.push(...args[0].items)
        return self
      case 'size':
        return items.length
      case 'remove':
        change()
        items.splice(at(0), 1)
        return self
      case 'reverse':
        change()
        items.reverse()
        return self
      case 'sort':
        change()
        items.sort((a, b) => num(a, host) - num(b, host))
        return self
      case 'shuffle':
        change()
        for (let i = items.length - 1; i > 0; i--) {
          const j = Math.floor(host.random() * (i + 1))
          ;[items[i], items[j]] = [items[j], items[i]]
        }
        return self
      case 'lock':
        self.locked = true
        return self
    }
  }
  if (self instanceof HashValue) {
    const change = () => {
      if (self.locked)
        throw new AsmError("This hashtable is locked and can't change")
    }
    switch (name) {
      case 'put':
        change()
        for (let i = 0; i + 1 < args.length; i += 2)
          self.map.set(hashKey(args[i]), { key: args[i], value: args[i + 1] })
        return self
      case 'get':
        return self.map.get(hashKey(args[0]))?.value ?? null
      case 'containsKey':
        return self.map.has(hashKey(args[0]))
      case 'keys':
        return new ListValue([...self.map.values()].map((e) => e.key))
      case 'remove':
        change()
        self.map.delete(hashKey(args[0]))
        return self
      case 'lock':
        self.locked = true
        return self
    }
  }
  if (self instanceof StructValue) {
    const fields = [...self.fields.keys()]
    switch (name) {
      case 'getStructName':
        return self.type
      case 'getNoOfFields':
        return fields.length
      case 'getFieldNames':
        return new ListValue(fields)
      case 'get':
      case 'set': {
        const key = typeof args[0] === 'string' ? args[0] : fields[n(0)]
        if (!self.fields.has(key))
          throw new AsmError(`${self.type} has no field '${text(args[0])}'`)
        if (name === 'get') return self.fields.get(key) ?? null
        self.fields.set(key, args[1])
        return self
      }
    }
  }
  if (self instanceof VectorValue) {
    switch (name) {
      case 'get':
        return [self.x, self.y, self.z][n(0)] ?? null
      case 'getX':
        return self.x
      case 'getY':
        return self.y
      case 'getZ':
        return self.z
      case 'X': {
        const v = args[0]
        if (!(v instanceof VectorValue)) break
        return new VectorValue(
          self.y * v.z - self.z * v.y,
          self.z * v.x - self.x * v.z,
          self.x * v.y - self.y * v.x,
        )
      }
    }
  }
  if (self instanceof MatrixValue) {
    if (name === 'get') return self.m[n(0) * 4 + n(1)] ?? null
    if (name === 'set') {
      self.m[n(0) * 4 + n(1)] = n(2)
      return self
    }
  }
  if (self instanceof BinaryValue) {
    const m = /^(?:(u)?get|get)(\w*?)(Size)?$/.exec(name)
    if (m) {
      const part = self.parts.get(m[2]) ?? {
        offset: 0,
        size: self.bytes.length,
      }
      if (m[2] && !self.parts.has(m[2]))
        throw new AsmError(`This file has no part called '${m[2]}'`)
      if (m[3]) return part.size
      const index = args.length ? Math.trunc(n(0)) : 0
      if (index < 0 || index >= part.size)
        throw new AsmError(
          `There is no byte ${index}: the size is ${part.size}`,
        )
      const byte = self.bytes[part.offset + index]
      return m[1] ? byte : (byte << 24) >> 24
    }
  }
  if (self instanceof SidValue && name === 'getData') {
    const index = Math.trunc(n(0))
    if (index < 0 || index >= self.data.length)
      throw new AsmError(`There is no byte ${index} in this SID file`)
    return self.data[index]
  }
  throw new AsmError(`${upperFirst(typeName(self))} has no function '${name}'`)
}

const upperFirst = (s: string) => s[0].toUpperCase() + s.slice(1)

/** `a + b` and friends. */
export function operate(op: string, a: Value, b: Value, host: Host): Value {
  if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN
  if (op === '==') return same(a, b, host)
  if (op === '!=') return !same(a, b, host)
  if (op === '+' && (typeof a === 'string' || typeof b === 'string'))
    return text(a) + text(b)
  if (a instanceof VectorValue) {
    if (b instanceof VectorValue) {
      if (op === '+') return new VectorValue(a.x + b.x, a.y + b.y, a.z + b.z)
      if (op === '-') return new VectorValue(a.x - b.x, a.y - b.y, a.z - b.z)
      if (op === '*') return a.x * b.x + a.y * b.y + a.z * b.z
    } else if (op === '*' || op === '/') {
      const s = op === '*' ? num(b, host) : 1 / num(b, host)
      return new VectorValue(a.x * s, a.y * s, a.z * s)
    }
  }
  if (a instanceof MatrixValue && op === '*') {
    if (b instanceof MatrixValue) return multiply(a, b)
    if (b instanceof VectorValue) return transform(a, b)
  }
  const x = num(a, host)
  const y = num(b, host)
  switch (op) {
    case '+':
      return x + y
    case '-':
      return x - y
    case '*':
      return x * y
    case '/':
      return x / y
    case '<':
      return x < y
    case '>':
      return x > y
    case '<=':
      return x <= y
    case '>=':
      return x >= y
  }
  return bits(op, x, y)
}
