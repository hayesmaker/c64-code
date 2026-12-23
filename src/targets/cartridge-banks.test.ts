import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import {
  createProject,
  findFile,
  isText,
  putFiles,
  setText,
} from '@/project/project'
import { setTarget } from './targets'
import type { Project } from '@/project/project'

const blank = createProject({ name: 'Game' })
const build = (p: Project) => {
  const r = buildProject(p)
  expect(r.diagnostics).toEqual([])
  return r.program ?? { name: '', bytes: new Uint8Array() }
}
const textOf = (p: Project, path: string) => {
  const f = findFile(p, path)
  return f && isText(f) ? f.text : ''
}

describe('cartridges', () => {
  it('puts files in banks, where the program can get at them', async () => {
    const reads = setText(
      blank,
      'main.asm',
      `BasicUpstart2(start)
start: lda #9
  sta $de00
  lda $8000
  sta $0400
  jmp *
`,
    )
    const { project } = setTarget(
      putFiles(reads, [
        { path: 'data.bin', bytes: new Uint8Array(9000).fill(0x55) },
      ]),
      'ocean',
    )
    const text = textOf(project, 'ocean.asm').replace(
      '// .eval files.put(8, LoadBinary("levels.bin"))',
      '.eval files.put(8, LoadBinary("data.bin"))',
    )
    const c64 = await runPrg(build(setText(project, 'ocean.asm', text)).bytes)
    expect(c64.ramRead(0x0400)).toBe(0x55)
  }, 30_000)
})
