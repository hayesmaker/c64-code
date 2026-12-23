import { CPUS } from '@/asm/opcodes'
import type { Mode } from '@/asm/opcodes'

/** What an instruction does to memory, apart from being read itself. */
interface Effect {
  mode: Mode
  reads: boolean
  writes: boolean
  /** Bytes pushed, or pulled when negative. */
  stack: number
}

const WRITES = new Set('sta stx sty sax ahx sha shx shy tas shs'.split(' '))
const READS_AND_WRITES = new Set(
  'inc dec asl lsr rol ror slo rla sre rra dcp dcm isc ins isb'.split(' '),
)
const STACK: Record<string, number> = {
  brk: 3,
  jsr: 2,
  pha: 1,
  php: 1,
  pla: -1,
  plp: -1,
  rts: -2,
  rti: -3,
}

const EFFECTS: Array<Effect | undefined> = []
for (const [name, modes] of CPUS._6502)
  for (const [mode, op] of Object.entries(modes)) {
    const inMemory = !['noarg', 'imm', 'rel'].includes(mode)
    const jump = name === 'jmp' || name === 'jsr'
    EFFECTS[op] = {
      mode: mode as Mode,
      reads: inMemory && !jump && !WRITES.has(name),
      writes: inMemory && (WRITES.has(name) || READS_AND_WRITES.has(name)),
      stack: STACK[name] ?? 0,
    }
  }

export interface Cpu {
  pc: number
  x: number
  y: number
  sp: number
}

/**
 * Every address the instruction at the PC is about to read or write. The
 * instruction's own bytes don't count, nor do the needless reads and writes
 * the 6502 does on the way.
 */
export function accesses(
  read: (address: number) => number,
  { pc, x, y, sp }: Cpu,
  found: (address: number, how: 'read' | 'write') => void,
) {
  const effect = EFFECTS[read(pc)]
  if (!effect) return
  const { mode, reads, writes, stack } = effect
  for (let i = 0; i < stack; i++) found(0x100 + ((sp - i) & 0xff), 'write')
  for (let i = 1; i <= -stack; i++) found(0x100 + ((sp + i) & 0xff), 'read')
  if (!reads && !writes && mode !== 'ind') return
  const low = read((pc + 1) & 0xffff)
  const word = () => low | (read((pc + 2) & 0xffff) << 8)
  const pointer = (zp: number) => {
    found(zp, 'read')
    found((zp + 1) & 0xff, 'read')
    return read(zp) | (read((zp + 1) & 0xff) << 8)
  }
  let at: number
  switch (mode) {
    case 'zp':
      at = low
      break
    case 'zpx':
      at = (low + x) & 0xff
      break
    case 'zpy':
      at = (low + y) & 0xff
      break
    case 'izx':
      at = pointer((low + x) & 0xff)
      break
    case 'izy':
      at = (pointer(low) + y) & 0xffff
      break
    case 'abs':
      at = word()
      break
    case 'abx':
      at = (word() + x) & 0xffff
      break
    case 'aby':
      at = (word() + y) & 0xffff
      break
    case 'ind': {
      // jmp ($10ff) takes its high byte from $1000.
      const from = word()
      found(from, 'read')
      found((from & 0xff00) | ((from + 1) & 0xff), 'read')
      return
    }
    default:
      return
  }
  if (reads) found(at, 'read')
  if (writes) found(at, 'write')
}
