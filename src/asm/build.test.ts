import { describe, expect, it } from 'vitest'
import { buildProject, runnable } from './build'
import { runPrg } from '@/emulator/run-prg'
import { createProject } from '@/project/project'

describe('buildProject', () => {
  it('assembles a new project without problems', () => {
    const r = buildProject(createProject({ name: 'New' }))
    expect(r.diagnostics).toEqual([])
    expect(r.program?.name).toBe('main.prg')
  })

  it('gives a new project something that is plainly running', async () => {
    const r = buildProject(createProject({ name: 'New' }))
    const c64 = await runPrg(r.program?.bytes ?? new Uint8Array())
    const looks = new Set<string>()
    for (let i = 0; i < 40; i++) {
      c64.frames(1)
      looks.add(c64.screen().join())
    }
    expect(looks.size).toBeGreaterThan(5)
    // "hello" in screen codes, in the middle
    const at = 0x0400 + 12 * 40 + 10
    expect([0, 1, 2, 3, 4].map((i) => c64.ramRead(at + i))).toEqual([
      8, 5, 12, 12, 15,
    ])
  }, 30_000)

  it('takes the program from .file when that is where it goes', () => {
    const r = buildProject({
      main: 'main.asm',
      files: [
        {
          path: 'main.asm',
          text: '.file [name="game.prg", segments="Code"]\n.segment Code [start=$1000]\n rts\n',
        },
      ],
    })
    expect(r.program).toEqual({
      name: 'game.prg',
      bytes: Uint8Array.of(0, 0x10, 0x60),
    })
  })
})

describe('runnable', () => {
  it('leaves a program with a BASIC line alone', () => {
    const prg = Uint8Array.of(1, 8, 0x0b, 8)
    expect(runnable(prg)).toEqual({ prg })
  })

  it('runs on a C64, with and without a BASIC line', async () => {
    const build = (text: string) => {
      const r = buildProject({
        main: 'a.asm',
        files: [{ path: 'a.asm', text }],
      })
      return runnable(r.program?.bytes ?? new Uint8Array())
    }
    const body = 'start: lda #$2a\n sta $c000\n jmp *\n'
    const direct = build(`*=$1000\n${body}`)
    expect(direct.sys).toBe(0x1000)
    const basic = build(`BasicUpstart2(start)\n${body}`)
    expect(basic.sys).toBeUndefined()
    for (const { prg } of [direct, basic]) {
      const c64 = await runPrg(prg)
      expect(c64.ramRead(0xc000)).toBe(0x2a)
    }
  }, 30_000)
})
