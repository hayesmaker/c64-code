import { parseBuildOptions } from '@/project/build-options'
import { describe, expect, it } from 'vitest'
import { buildProject, canStart, runnable } from './build'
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

  it('knows what RUN can’t start', () => {
    const at = (start: number, ...bytes: Array<number>) =>
      Uint8Array.of(start & 255, start >> 8, ...bytes)
    expect(canStart(at(0x0801, 0x0b, 8))).toBe(true)
    expect(canStart(at(0x1000, 0x60))).toBe(true)
    // A game's memory from $0800, as in Rainbow Islands
    expect(canStart(at(0x0800, 2, 5, 8, 11, 14, 16, 19, 21))).toBe(false)
    expect(canStart(at(0x0805, 0x60))).toBe(false)
    expect(canStart(at(0x0800, 0, 11, 8, 10, 0, 0x9e, 50, 48, 54, 49, 0))).toBe(
      true,
    )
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

describe('build options', () => {
  const build = (options: string) =>
    buildProject({
      main: 'src/main.asm',
      options,
      files: [
        { path: 'lib/speed.asm', text: '.byte 9' },
        {
          path: 'src/main.asm',
          text: `#import "speed.asm"
#if DEBUG
.byte 1
#endif
.function opt(name, def) {
    .if (cmdLineVars.containsKey(name)) .return cmdLineVars.get(name).asNumber()
    .return def
}
.byte opt("LIVES", 3)
`,
        },
      ],
    })
  const bytes = (options: string) => [
    ...(build(options).prg?.subarray(2) ?? []),
  ]

  it('work as on KickAssembler’s command line', () => {
    expect(bytes('-libdir lib')).toEqual([9, 3])
    expect(bytes('-define DEBUG -libdir "lib" :LIVES=5')).toEqual([9, 1, 5])
    expect(build('').ok).toBe(false)
  })

  it('may come straight from a build script, but must make sense', () => {
    expect(
      parseBuildOptions(
        '-odir out -symbolfile -define A :B="x y" -vicesymbols',
      ),
    ).toEqual({
      options: {
        defines: ['A'],
        libDirs: [],
        vars: { B: 'x y' },
        outDir: 'out',
        symbolFile: true,
      },
    })
    const error = (text: string) => parseBuildOptions(text).error
    expect(error('-define')).toMatch(/needs something after it/)
    expect(error('-define -libdir x')).toMatch(/-define needs/)
    expect(error('-replacefile a b')).toMatch(/isn’t an option here/)
    expect(error(':LIVES')).toMatch(/:NAME=value/)
    expect(error('-define "A')).toMatch(/quote/)
  })
})
