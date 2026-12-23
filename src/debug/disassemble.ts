import { CPUS, STANDARD, modeSize } from '@/asm/opcodes'
import type { Mode } from '@/asm/opcodes'

/** Opcode → how it's written. Documented names win over undocumented ones. */
const BY_OPCODE = new Map<number, { name: string; mode: Mode }>()
for (const documented of [false, true])
  for (const [name, modes] of CPUS._6502)
    if (name in STANDARD === documented)
      for (const [mode, op] of Object.entries(modes))
        BY_OPCODE.set(op, { name, mode: mode as Mode })

export interface Disassembled {
  address: number
  bytes: Array<number>
  text: string
}

const hex = (n: number, digits: number) =>
  `$${n.toString(16).padStart(digits, '0')}`

/** The next few instructions in memory. */
export function disassemble(
  read: (address: number) => number,
  from: number,
  count: number,
  /** What an address is called, if anything. */
  nameOf: (address: number) => string | undefined = () => undefined,
): Array<Disassembled> {
  const out: Array<Disassembled> = []
  let address = from
  for (let i = 0; i < count; i++) {
    const op = BY_OPCODE.get(read(address))
    const size = op ? modeSize(op.mode) : 1
    const bytes = Array.from({ length: size }, (_, n) =>
      read((address + n) & 0xffff),
    )
    out.push({
      address,
      bytes,
      text: op
        ? `${op.name} ${argument(op.mode, bytes, address, nameOf)}`.trim()
        : `.byte ${hex(bytes[0], 2)}`,
    })
    address = (address + size) & 0xffff
  }
  return out
}

function argument(
  mode: Mode,
  bytes: Array<number>,
  address: number,
  nameOf: (address: number) => string | undefined,
): string {
  const [, low = 0, high = 0] = bytes
  const zp = () => nameOf(low) ?? hex(low, 2)
  const word = (n: number) => nameOf(n) ?? hex(n, 4)
  const abs = () => word(low | (high << 8))
  switch (mode) {
    case 'noarg':
      return ''
    case 'imm':
      return `#${hex(low, 2)}`
    case 'zpx':
      return `${zp()},x`
    case 'zpy':
      return `${zp()},y`
    case 'izx':
      return `(${zp()},x)`
    case 'izy':
      return `(${zp()}),y`
    case 'abs':
      return abs()
    case 'abx':
      return `${abs()},x`
    case 'aby':
      return `${abs()},y`
    case 'ind':
      return `(${abs()})`
    case 'rel':
      return word((address + 2 + ((low << 24) >> 24)) & 0xffff)
    default:
      return zp()
  }
}
