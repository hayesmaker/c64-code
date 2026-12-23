import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import { createProject } from '@/project/project'
import { setTarget } from './targets'
import type { Project } from '@/project/project'
import type { TargetId } from './sources'

const build = (p: Project) => {
  const r = buildProject(p)
  expect(r.diagnostics).toEqual([])
  return r.program ?? { name: '', bytes: new Uint8Array() }
}
/** A program with something at the end of memory, and under the chips. */
const big = (end: string) =>
  createProject({
    name: 'Big',
    files: [
      {
        path: 'main.asm',
        text: `BasicUpstart2(start)
* = $1000
start: sei
  lda #$34
  sta $01
  lda last
  ldx #$37
  stx $01
  sta $0400
  jmp *
  .fill ${end} - *, i * 7 + (i >> 8)
last: .byte $2a
`,
      },
    ],
  })

describe('cartridges', () => {
  it.each([['ocean'], ['easyflash'], ['magicdesk'], ['gmod2']] as Array<
    [TargetId]
  >)(
    'fits a program of nearly all of memory: %s',
    async (id) => {
      const { project } = setTarget(big('$fff0'), id)
      const c64 = await runPrg(build(project).bytes)
      expect(c64.ramRead(0x0400)).toBe(0x2a)
      const under = setTarget(big('$d123'), id).project
      const chips = await runPrg(build(under).bytes)
      expect(chips.ramRead(0x0400)).toBe(0x2a)
    },
    30_000,
  )
})
