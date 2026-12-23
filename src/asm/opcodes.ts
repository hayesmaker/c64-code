/**
 * 6502 opcodes by mnemonic and addressing mode, from the KickAssembler
 * manual's reference tables. Each entry is `mode:opcode` pairs in hex.
 */
export type Mode =
  | 'noarg'
  | 'imm'
  | 'zp'
  | 'zpx'
  | 'zpy'
  | 'izx'
  | 'izy'
  | 'abs'
  | 'abx'
  | 'aby'
  | 'ind'
  | 'rel'
  | 'izp'
  | 'zprel'
  | 'indx'

/** The documented 6502 instructions. */
export const STANDARD: Record<string, string> = {
  adc: 'imm:69 zp:65 zpx:75 izx:61 izy:71 abs:6d abx:7d aby:79',
  and: 'imm:29 zp:25 zpx:35 izx:21 izy:31 abs:2d abx:3d aby:39',
  asl: 'noarg:0a zp:06 zpx:16 abs:0e abx:1e',
  bcc: 'rel:90',
  bcs: 'rel:b0',
  beq: 'rel:f0',
  bit: 'zp:24 abs:2c',
  bmi: 'rel:30',
  bne: 'rel:d0',
  bpl: 'rel:10',
  brk: 'noarg:00',
  bvc: 'rel:50',
  bvs: 'rel:70',
  clc: 'noarg:18',
  cld: 'noarg:d8',
  cli: 'noarg:58',
  clv: 'noarg:b8',
  cmp: 'imm:c9 zp:c5 zpx:d5 izx:c1 izy:d1 abs:cd abx:dd aby:d9',
  cpx: 'imm:e0 zp:e4 abs:ec',
  cpy: 'imm:c0 zp:c4 abs:cc',
  dec: 'zp:c6 zpx:d6 abs:ce abx:de',
  dex: 'noarg:ca',
  dey: 'noarg:88',
  eor: 'imm:49 zp:45 zpx:55 izx:41 izy:51 abs:4d abx:5d aby:59',
  inc: 'zp:e6 zpx:f6 abs:ee abx:fe',
  inx: 'noarg:e8',
  iny: 'noarg:c8',
  jmp: 'abs:4c ind:6c',
  jsr: 'abs:20',
  lda: 'imm:a9 zp:a5 zpx:b5 izx:a1 izy:b1 abs:ad abx:bd aby:b9',
  ldx: 'imm:a2 zp:a6 zpy:b6 abs:ae aby:be',
  ldy: 'imm:a0 zp:a4 zpx:b4 abs:ac abx:bc',
  lsr: 'noarg:4a zp:46 zpx:56 abs:4e abx:5e',
  nop: 'noarg:ea',
  ora: 'imm:09 zp:05 zpx:15 izx:01 izy:11 abs:0d abx:1d aby:19',
  pha: 'noarg:48',
  php: 'noarg:08',
  pla: 'noarg:68',
  plp: 'noarg:28',
  rol: 'noarg:2a zp:26 zpx:36 abs:2e abx:3e',
  ror: 'noarg:6a zp:66 zpx:76 abs:6e abx:7e',
  rti: 'noarg:40',
  rts: 'noarg:60',
  sbc: 'imm:e9 zp:e5 zpx:f5 izx:e1 izy:f1 abs:ed abx:fd aby:f9',
  sec: 'noarg:38',
  sed: 'noarg:f8',
  sei: 'noarg:78',
  sta: 'zp:85 zpx:95 izx:81 izy:91 abs:8d abx:9d aby:99',
  stx: 'zp:86 zpy:96 abs:8e',
  sty: 'zp:84 zpx:94 abs:8c',
  tax: 'noarg:aa',
  tay: 'noarg:a8',
  tsx: 'noarg:ba',
  txa: 'noarg:8a',
  txs: 'noarg:9a',
  tya: 'noarg:98',
}

/** Undocumented 6502 instructions, on by default as in KickAssembler. */
export const ILLEGAL: Record<string, string> = {
  ahx: 'izy:93 aby:9f',
  alr: 'imm:4b',
  anc: 'imm:0b',
  anc2: 'imm:2b',
  ane: 'imm:8b',
  arr: 'imm:6b',
  asr: 'imm:4b',
  axs: 'imm:cb',
  dcm: 'zp:c7 zpx:d7 izx:c3 izy:d3 abs:cf abx:df aby:db',
  dcp: 'zp:c7 zpx:d7 izx:c3 izy:d3 abs:cf abx:df aby:db',
  ins: 'zp:e7 zpx:f7 izx:e3 izy:f3 abs:ef abx:ff aby:fb',
  isb: 'zp:e7 zpx:f7 izx:e3 izy:f3 abs:ef abx:ff aby:fb',
  isc: 'zp:e7 zpx:f7 izx:e3 izy:f3 abs:ef abx:ff aby:fb',
  lae: 'aby:bb',
  las: 'aby:bb',
  lax: 'imm:ab zp:a7 zpy:b7 izx:a3 izy:b3 abs:af aby:bf',
  lds: 'aby:bb',
  lxa: 'imm:ab zp:a7 zpy:b7 izx:a3 izy:b3 abs:af aby:bf',
  nop: 'noarg:ea imm:80 zp:04 zpx:14 abs:0c abx:1c',
  rla: 'zp:27 zpx:37 izx:23 izy:33 abs:2f abx:3f aby:3b',
  rra: 'zp:67 zpx:77 izx:63 izy:73 abs:6f abx:7f aby:7b',
  sax: 'zp:87 zpy:97 izx:83 abs:8f',
  sbc2: 'imm:eb',
  sbx: 'imm:cb',
  sha: 'izy:93 aby:9f',
  shs: 'aby:9b',
  shx: 'aby:9e',
  shy: 'abx:9c',
  slo: 'zp:07 zpx:17 izx:03 izy:13 abs:0f abx:1f aby:1b',
  sre: 'zp:47 zpx:57 izx:43 izy:53 abs:4f abx:5f aby:5b',
  tas: 'aby:9b',
  xaa: 'imm:8b',
}

/** C64 DTV extras (`.cpu dtv`). */
export const DTV: Record<string, string> = {
  bra: 'rel:12',
  sac: 'imm:32',
  sir: 'imm:42',
}

/** 65C02 changes to the standard set (`.cpu _65c02`). */
export const C02: Record<string, string> = {
  adc: 'zp:65 zpx:75 izx:61 izy:71 abs:6d abx:7d aby:79 izp:72',
  and: 'zp:25 zpx:35 izx:21 izy:31 abs:2d abx:3d aby:39 izp:32',
  bbr0: 'zprel:0f',
  bbr1: 'zprel:1f',
  bbr2: 'zprel:2f',
  bbr3: 'zprel:3f',
  bbr4: 'zprel:4f',
  bbr5: 'zprel:5f',
  bbr6: 'zprel:6f',
  bbr7: 'zprel:7f',
  bbs0: 'zprel:8f',
  bbs1: 'zprel:9f',
  bbs2: 'zprel:af',
  bbs3: 'zprel:bf',
  bbs4: 'zprel:cf',
  bbs5: 'zprel:df',
  bbs6: 'zprel:ef',
  bbs7: 'zprel:ff',
  bit: 'zp:24 zpx:34 abs:2c abx:3c',
  bra: 'rel:80',
  cmp: 'zp:c5 zpx:d5 izx:c1 izy:d1 abs:cd abx:dd aby:d9 izp:d2',
  dec: 'noarg:3a zp:c6 zpx:d6 abs:ce abx:de',
  eor: 'zp:45 zpx:55 izx:41 izy:51 abs:4d abx:5d aby:59 izp:52',
  inc: 'noarg:1a zp:e6 zpx:f6 abs:ee abx:fe',
  jmp: 'abs:4c ind:6c indx:7c',
  lda: 'zp:a5 zpx:b5 izx:a1 izy:b1 abs:ad abx:bd aby:b9 izp:b2',
  ora: 'zp:05 zpx:15 izx:01 izy:11 abs:0d abx:1d aby:19 izp:12',
  phx: 'noarg:da',
  phy: 'noarg:5a',
  plx: 'noarg:fa',
  ply: 'noarg:7a',
  rmb0: 'zp:07',
  rmb1: 'zp:17',
  rmb2: 'zp:27',
  rmb3: 'zp:37',
  rmb4: 'zp:47',
  rmb5: 'zp:57',
  rmb6: 'zp:67',
  rmb7: 'zp:77',
  sbc: 'zp:e5 zpx:f5 izx:e1 izy:f1 abs:ed abx:fd aby:f9 izp:f2',
  smb0: 'zp:87',
  smb1: 'zp:97',
  smb2: 'zp:a7',
  smb3: 'zp:b7',
  smb4: 'zp:c7',
  smb5: 'zp:d7',
  smb6: 'zp:e7',
  smb7: 'zp:f7',
  sta: 'zp:85 zpx:95 izx:81 izy:91 abs:8d abx:9d aby:99 izp:92',
  stp: 'imm:db',
  stz: 'zp:64 zpx:74 abs:9c abx:9e',
  trb: 'zp:14 abs:1c',
  tsb: 'zp:04 abs:0c',
  wai: 'imm:cb',
}

export type OpcodeTable = Map<string, Partial<Record<Mode, number>>>

function table(...sources: Array<Record<string, string>>): OpcodeTable {
  const out: OpcodeTable = new Map()
  for (const source of sources) {
    for (const [name, text] of Object.entries(source)) {
      const modes = { ...out.get(name) }
      for (const pair of text.split(' ')) {
        const [mode, hex] = pair.split(':')
        modes[mode as Mode] = parseInt(hex, 16)
      }
      out.set(name, modes)
    }
  }
  return out
}

export const CPUS: Record<string, OpcodeTable> = {
  _6502NoIllegals: table(STANDARD),
  _6502: table(STANDARD, ILLEGAL),
  dtv: table(STANDARD, ILLEGAL, DTV),
  _65c02: table(STANDARD, C02),
}

/** Every mnemonic of any CPU: what the parser treats as an instruction. */
export const MNEMONICS: ReadonlySet<string> = new Set(
  Object.values(CPUS).flatMap((cpu) => [...cpu.keys()]),
)

/** Bytes an instruction takes, opcode included. */
export function modeSize(mode: Mode): number {
  switch (mode) {
    case 'noarg':
      return 1
    case 'abs':
    case 'abx':
    case 'aby':
    case 'ind':
    case 'indx':
    case 'zprel':
      return 3
    default:
      return 2
  }
}

/** Mode names in opcode constants such as LDA_IMM and STA_ABSX. */
const CONSTANT_SUFFIX: Record<Mode, string> = {
  noarg: '',
  imm: '_IMM',
  zp: '_ZP',
  zpx: '_ZPX',
  zpy: '_ZPY',
  izx: '_IZPX',
  izy: '_IZPY',
  abs: '_ABS',
  abx: '_ABSX',
  aby: '_ABSY',
  ind: '_IND',
  rel: '_REL',
  izp: '_IZP',
  zprel: '_ZPREL',
  indx: '_INDX',
}

/** RTS, LDA_IMM, … → opcode. */
export const OPCODE_CONSTANTS: ReadonlyMap<string, number> = new Map(
  [...CPUS._6502].flatMap(([name, modes]) =>
    Object.entries(modes).map(([mode, op]): [string, number] => [
      name.toUpperCase() + CONSTANT_SUFFIX[mode as Mode],
      op,
    ]),
  ),
)

/** Opcode → instruction size, for asmCommandSize(). */
export const OPCODE_SIZES: ReadonlyMap<number, number> = new Map(
  [...CPUS._6502.values()].flatMap((modes) =>
    Object.entries(modes).map(([mode, op]): [number, number] => [
      op,
      modeSize(mode as Mode),
    ]),
  ),
)
