import { describe, expect, it } from 'vitest'
import { buildProject, runnable } from './build'
import { CPUS, MNEMONICS } from './opcodes'
import { opcodeHelp } from './opcode-help'
import { runPrg } from '@/emulator/run-prg'

/** Where the program below leaves its measurements. */
const RESULTS = 0x7000

interface Case {
  what: string
  opcode: number
  arg: Array<string>
  before?: string
  x?: number
  y?: number
  cycles: number
}

/** Every way to run every C64 instruction, with the cycles we claim. */
function cases(): Array<Case> {
  const out: Array<Case> = []
  for (const name of CPUS._6502.keys()) {
    // It leaves through the KERNAL's interrupt vector: not timed here.
    if (name === 'brk') continue
    for (const m of opcodeHelp(name)?.modes ?? []) {
      const { opcode, cycles = -1 } = m
      const add = (note: string, c: Partial<Case>) =>
        out.push({
          what: `${m.example}${note}`,
          opcode,
          arg: [],
          cycles,
          ...c,
        })
      switch (m.mode) {
        case 'noarg':
          add('', {
            before: {
              rts: 'lda #>(next-1)\n pha\n lda #<(next-1)\n pha',
              rti: 'lda #>next\n pha\n lda #<next\n pha\n lda #$24\n pha',
              // Flags to pull: interrupts stay off
              plp: 'lda #$24\n pha',
              pla: 'pha',
            }[name],
          })
          break
        case 'imm':
          add('', { arg: ['0'] })
          break
        case 'rel':
          // Of each pair of branches one is taken here: both ways are covered
          // by setting the flags with plp first.
          for (const flags of [0x24, 0xe7]) {
            const flag = { 0x10: 0x80, 0x50: 0x40, 0x90: 1, 0xd0: 2 }[
              opcode & 0xd0
            ]
            const taken = !!(flags & (flag ?? 0)) === !!(opcode & 0x20)
            add(taken ? ' taken' : ' not taken', {
              arg: ['0'],
              before: `lda #${flags}\n pha\n plp`,
              cycles: cycles + (taken ? 1 : 0),
            })
          }
          break
        case 'zp':
        case 'zpx':
        case 'zpy':
        case 'izx':
          add('', { arg: ['$fb'] })
          break
        case 'izy':
          add('', { arg: ['$fb'] })
          if (m.extra === 'page')
            add(' crossing', { arg: ['$fb'], y: 0xff, cycles: cycles + 1 })
          break
        case 'ind':
          add('', { arg: ['<vector', '>vector'] })
          break
        default:
          if (name === 'jmp' || name === 'jsr')
            add('', { arg: ['<next', '>next'] })
          else add('', { arg: ['$10', '$c0'] })
          if (m.extra === 'page')
            add(' crossing', {
              arg: ['$10', '$c0'],
              x: 0xff,
              y: 0xff,
              cycles: cycles + 1,
            })
      }
    }
  }
  return out
}

const source = (list: Array<Case>) => `
BasicUpstart2(start)
*=$0900
start: sei
 lda #$7f
 sta $dd0d
 lda #0
 sta $d011      // no bad lines to steal cycles
 sta $d015
 ldx #0         // let the frame finish
 ldy #40
!: dex
 bne !-
 dey
 bne !-
 jsr measure    // the cost of measuring, last in the list
 .word 0
measure: pla
 pla
${[...list, { what: 'nothing', opcode: -1, arg: [], cycles: 0 } as Case]
  .map(
    (c, i) => `{
 lda #$10
 sta $fb
 lda #$c0
 sta $fc
 lda #0
 sta $dd0e
 lda #$ff
 sta $dd04
 sta $dd05
 tsx
 stx $02
 ${c.before ?? ''}
 ldx #${c.x ?? 0}
 ldy #${c.y ?? 0}
 lda #$11
 ${c.before?.includes('plp') ? `sta $dd0e\n ${c.before.split('\n')[0]}\n pha\n plp` : 'sta $dd0e'}
 ${c.opcode < 0 ? '' : `.byte ${[c.opcode, ...c.arg].join()}`}
next: lda $dd04
 sta ${RESULTS + i}
 ldx $02
 txs
 cld
 sei
 jmp over
vector: .word next
over:
}`,
  )
  .join('\n')}
 lda #$2a
 sta ${RESULTS - 1}
 jmp *
`

describe('opcodeHelp', () => {
  it('explains every mnemonic', () => {
    for (const name of MNEMONICS) {
      const help = opcodeHelp(name)
      expect(help?.does, name).toBeTruthy()
      expect(help?.modes.length, name).toBeGreaterThan(0)
    }
    expect(opcodeHelp('LDA')?.name).toBe('lda')
    expect(opcodeHelp('foo')).toBeUndefined()
  })

  it('has the cycle counts a C64 takes', async () => {
    const list = cases()
    const r = buildProject({
      main: 'a.asm',
      files: [{ path: 'a.asm', text: source(list) }],
    })
    expect(r.diagnostics).toEqual([])
    const c64 = await runPrg(runnable(r.program?.bytes ?? new Uint8Array()).prg)
    expect(c64.ramRead(RESULTS - 1)).toBe(0x2a)
    const nothing = c64.ramRead(RESULTS + list.length)
    // Setting the flags takes place inside the measurement: lda #, pha, plp
    const measured = list.map((c, i) => {
      const flags = c.before?.includes('plp') ? 9 : 0
      return `${c.what}: ${nothing - c64.ramRead(RESULTS + i) - flags}`
    })
    expect(measured).toEqual(list.map((c) => `${c.what}: ${c.cycles}`))
  }, 30_000)
})
