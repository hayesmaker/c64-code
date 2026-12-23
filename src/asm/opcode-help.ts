import { CPUS, modeSize } from './opcodes'
import type { Mode } from './opcodes'

/** What each instruction does, and the flags it changes. */
const WHAT: Record<string, [does: string, flags?: string]> = {
  adc: ['Add to A, with carry', 'N V Z C'],
  and: ['A = A AND value', 'N Z'],
  asl: ['Shift left: doubles the value', 'N Z C'],
  bcc: ['Branch if carry is clear (less than, after cmp)'],
  bcs: ['Branch if carry is set (greater or equal, after cmp)'],
  beq: ['Branch if equal, or zero'],
  bit: [
    'Test bits: Z from A AND value, N and V from its bits 7 and 6',
    'N V Z',
  ],
  bmi: ['Branch if minus (bit 7 is set)'],
  bne: ['Branch if not equal, or not zero'],
  bpl: ['Branch if plus (bit 7 is clear)'],
  brk: ['Software interrupt, through $fffe', 'I'],
  bvc: ['Branch if overflow is clear'],
  bvs: ['Branch if overflow is set'],
  clc: ['Clear carry (before adc)', 'C'],
  cld: ['Turn decimal mode off', 'D'],
  cli: ['Allow interrupts', 'I'],
  clv: ['Clear overflow', 'V'],
  cmp: ['Compare A with a value', 'N Z C'],
  cpx: ['Compare X with a value', 'N Z C'],
  cpy: ['Compare Y with a value', 'N Z C'],
  dec: ['Take 1 from memory', 'N Z'],
  dex: ['Take 1 from X', 'N Z'],
  dey: ['Take 1 from Y', 'N Z'],
  eor: ['A = A EXCLUSIVE OR value', 'N Z'],
  inc: ['Add 1 to memory', 'N Z'],
  inx: ['Add 1 to X', 'N Z'],
  iny: ['Add 1 to Y', 'N Z'],
  jmp: ['Jump'],
  jsr: ['Call a subroutine'],
  lda: ['Load A', 'N Z'],
  ldx: ['Load X', 'N Z'],
  ldy: ['Load Y', 'N Z'],
  lsr: ['Shift right: halves the value', 'N Z C'],
  nop: ['Do nothing'],
  ora: ['A = A OR value', 'N Z'],
  pha: ['Push A on the stack'],
  php: ['Push the flags on the stack'],
  pla: ['Pull A from the stack', 'N Z'],
  plp: ['Pull the flags from the stack', 'all'],
  rol: ['Rotate left through carry', 'N Z C'],
  ror: ['Rotate right through carry', 'N Z C'],
  rti: ['Return from an interrupt', 'all'],
  rts: ['Return from a subroutine'],
  sbc: ['Subtract from A, with borrow', 'N V Z C'],
  sec: ['Set carry (before sbc)', 'C'],
  sed: ['Turn decimal mode on', 'D'],
  sei: ['Hold off interrupts', 'I'],
  sta: ['Store A'],
  stx: ['Store X'],
  sty: ['Store Y'],
  tax: ['Copy A to X', 'N Z'],
  tay: ['Copy A to Y', 'N Z'],
  tsx: ['Copy the stack pointer to X', 'N Z'],
  txa: ['Copy X to A', 'N Z'],
  txs: ['Copy X to the stack pointer'],
  tya: ['Copy Y to A', 'N Z'],
  // Undocumented
  ahx: ['Store A AND X AND (high byte + 1). Unstable'],
  alr: ['AND, then shift A right', 'N Z C'],
  anc: ['AND, then copy bit 7 to carry', 'N Z C'],
  anc2: ['AND, then copy bit 7 to carry', 'N Z C'],
  ane: ['A = (A OR a chip constant) AND X AND value. Unstable', 'N Z'],
  arr: ['AND, then rotate A right', 'N V Z C'],
  axs: ['X = (A AND X) − value', 'N Z C'],
  dcp: ['Take 1 from memory, then compare it with A', 'N Z C'],
  isc: ['Add 1 to memory, then subtract it from A', 'N V Z C'],
  las: ['A, X and the stack pointer = memory AND stack pointer', 'N Z'],
  lax: ['Load A and X. The # form is unstable', 'N Z'],
  rla: ['Rotate memory left, then AND it with A', 'N Z C'],
  rra: ['Rotate memory right, then add it to A', 'N V Z C'],
  sax: ['Store A AND X'],
  sbc2: ['Subtract from A, with borrow', 'N V Z C'],
  shx: ['Store X AND (high byte + 1). Unstable'],
  shy: ['Store Y AND (high byte + 1). Unstable'],
  slo: ['Shift memory left, then OR it with A', 'N Z C'],
  sre: ['Shift memory right, then EXCLUSIVE OR it with A', 'N Z C'],
  tas: ['Stack pointer = A AND X, stored AND (high byte + 1). Unstable'],
  // C64 DTV
  sac: ['Choose which registers act as A'],
  sir: ['Choose the register bank'],
  // 65C02
  bra: ['Branch always'],
  phx: ['Push X on the stack'],
  phy: ['Push Y on the stack'],
  plx: ['Pull X from the stack', 'N Z'],
  ply: ['Pull Y from the stack', 'N Z'],
  stp: ['Stop until reset'],
  stz: ['Store zero'],
  trb: ['Clear the bits of memory that are set in A', 'Z'],
  tsb: ['Set the bits of memory that are set in A', 'Z'],
  wai: ['Wait for an interrupt'],
}

/** Other names for the same instruction. */
const SAME: Record<string, string> = {
  asr: 'alr',
  dcm: 'dcp',
  ins: 'isc',
  isb: 'isc',
  lae: 'las',
  lds: 'las',
  lxa: 'lax',
  sbx: 'axs',
  sha: 'ahx',
  shs: 'tas',
  xaa: 'ane',
}

const STORES = new Set('sta stx sty sax ahx sha shx shy shs tas'.split(' '))
/** Read, change and write back. */
const CHANGES = new Set(
  'asl lsr rol ror inc dec slo rla sre rra dcp dcm isc isb ins'.split(' '),
)

type Counts = Partial<Record<Mode, number>>
const READ: Counts = {
  noarg: 2,
  imm: 2,
  zp: 3,
  zpx: 4,
  zpy: 4,
  izx: 6,
  izy: 5,
  abs: 4,
  abx: 4,
  aby: 4,
  rel: 2,
}
const STORE: Counts = { ...READ, izy: 6, abx: 5, aby: 5 }
const CHANGE: Counts = {
  noarg: 2,
  zp: 5,
  zpx: 6,
  abs: 6,
  abx: 7,
  aby: 7,
  izx: 8,
  izy: 8,
}
const SPECIAL: Record<string, Counts> = {
  brk: { noarg: 7 },
  jmp: { abs: 3, ind: 5 },
  jsr: { abs: 6 },
  pha: { noarg: 3 },
  php: { noarg: 3 },
  pla: { noarg: 4 },
  plp: { noarg: 4 },
  rti: { noarg: 6 },
  rts: { noarg: 6 },
}

export interface ModeHelp {
  mode: Mode
  opcode: number
  /** How it's written: `lda ($12),y`. */
  example: string
  bytes: number
  /** Undefined for CPUs that aren't in a C64. */
  cycles?: number
  /** What can add to `cycles`. */
  extra?: 'page' | 'branch'
}

export interface OpcodeHelp {
  name: string
  does: string
  flags?: string
  undocumented: boolean
  modes: Array<ModeHelp>
}

const EXAMPLES: Record<Mode, string> = {
  noarg: '',
  imm: '#$12',
  zp: '$12',
  zpx: '$12,x',
  zpy: '$12,y',
  izx: '($12,x)',
  izy: '($12),y',
  abs: '$1234',
  abx: '$1234,x',
  aby: '$1234,y',
  ind: '($1234)',
  rel: 'label',
  izp: '($12)',
  zprel: '$12,label',
  indx: '($1234,x)',
}
const ORDER = Object.keys(EXAMPLES) as Array<Mode>

export function opcodeHelp(mnemonic: string): OpcodeHelp | undefined {
  const name = mnemonic.toLowerCase()
  const c64 = CPUS._6502.get(name)
  const modes = c64 ?? CPUS.dtv.get(name) ?? CPUS._65c02.get(name)
  if (!modes) return undefined
  const [does, flags] = WHAT[SAME[name] ?? name] ?? bitInstruction(name)
  const counts =
    SPECIAL[name] ??
    (STORES.has(name) ? STORE : CHANGES.has(name) ? CHANGE : READ)
  return {
    name,
    does,
    flags,
    undocumented: !!c64 && !CPUS._6502NoIllegals.has(name),
    modes: ORDER.flatMap((mode) => {
      const opcode = modes[mode]
      if (opcode === undefined) return []
      const crosses =
        counts === READ && (mode === 'izy' || mode === 'abx' || mode === 'aby')
      return {
        mode,
        opcode,
        example: `${name} ${EXAMPLES[mode]}`.trim(),
        bytes: modeSize(mode),
        ...(c64 && {
          cycles: counts[mode],
          extra: crosses ? 'page' : mode === 'rel' ? 'branch' : undefined,
        }),
      }
    }),
  }
}

/** 65C02's rmb0…7, smb0…7, bbr0…7 and bbs0…7. */
function bitInstruction(name: string): [string] {
  const bit = name.slice(3)
  switch (name.slice(0, 3)) {
    case 'rmb':
      return [`Clear bit ${bit} of memory`]
    case 'smb':
      return [`Set bit ${bit} of memory`]
    case 'bbr':
      return [`Branch if bit ${bit} of memory is clear`]
    default:
      return [`Branch if bit ${bit} of memory is set`]
  }
}
