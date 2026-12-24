import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import { createProject } from '@/project/project'
import { TARGETS, setTarget } from './targets'
import type { Project } from '@/project/project'

const blank = createProject({ name: 'Game' })
const build = (p: Project) => {
  const r = buildProject(p)
  expect(r.diagnostics).toEqual([])
  return r.program ?? { name: '', bytes: new Uint8Array() }
}

describe('cartridges', () => {
  it.each(TARGETS.filter((t) => t.extension === '.crt').map((t) => [t.id]))(
    'starts from a cartridge: %s',
    async (id) => {
      const c64 = await runPrg(build(setTarget(blank, id).project).bytes)
      const at = 0x0400 + 12 * 40 + 10
      expect([0, 1, 2, 3, 4].map((i) => c64.ramRead(at + i))).toEqual([
        8, 5, 12, 12, 15,
      ])
    },
    30_000,
  )
})
