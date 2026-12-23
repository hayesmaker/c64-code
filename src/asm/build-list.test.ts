import { describe, expect, it } from 'vitest'
import { buildProject, isCartridge } from './build'
import { runPrg } from '@/emulator/run-prg'
import { SourceMap } from '@/debug/source-map'

const project = (files: Record<string, string>, options?: string) => ({
  main: 'game.build',
  options,
  files: Object.entries(files).map(([path, text]) => ({ path, text })),
})

/** An 8K cartridge that copies a program made by an earlier line and runs it. */
const CARTRIDGE = {
  'game.build': `// two programs
src/part.asm -odir out -symbolfile
cart.asm -libdir out
`,
  'src/part.asm': `* = $c000
start: lda #$2a
  sta $c100
  jmp *
`,
  'cart.asm': `#import "part.sym"
.encoding "ascii"
.segmentdef Crt [start=0, outBin="game.crt"]
.segmentdef Rom [start=$8000, max=$9fff]
.segment Crt
.text "C64 CARTRIDGE   "
.byte 0,0,0,$40, 1,0, 0,0, 0,1, 0,0,0,0,0,0
.text "TEST"
.fill 28, 0
.text "CHIP"
.byte 0,0,$20,$10, 0,0, 0,0, $80,0, $20,0
.segmentout [segments="Rom"]
.segment Rom
  .word cold, cold
  .byte $c3, $c2, $cd, $38, $30
cold: ldx #0
!: lda part,x
  sta start,x
  inx
  cpx #partEnd - part
  bne !-
  jmp start
part: .import c64 "part.prg"
partEnd: .fill $a000 - *, $ff
`,
}

describe('build lists', () => {
  it('makes a cartridge from several programs, and it runs', async () => {
    const r = buildProject(project(CARTRIDGE))
    expect(r.diagnostics).toEqual([])
    expect(r.program?.name).toBe('game.crt')
    const bytes = r.program?.bytes ?? new Uint8Array()
    expect(isCartridge(bytes)).toBe(true)
    expect(bytes.length).toBe(0x40 + 0x10 + 0x2000)
    const c64 = await runPrg(bytes)
    expect(c64.ramRead(0xc100)).toBe(0x2a)
  }, 30_000)

  it('uses what it just made, not an old copy in the project', () => {
    const r = buildProject(
      project({ ...CARTRIDGE, 'out/part.sym': '.label start=$1234\n' }),
    )
    expect(r.symbols.find((s) => s.name === 'start')?.value).toBe(0xc000)
    expect(r.symbols.some((s) => s.value === 0x1234)).toBe(false)
  })

  it('notices changes in any of the files, and only then', () => {
    const files = { ...CARTRIDGE }
    const first = buildProject(project(files))
    expect(buildProject(project(files)).program?.bytes).toBe(
      first.program?.bytes,
    )
    files['src/part.asm'] = files['src/part.asm'].replace('$2a', '$2b')
    const second = buildProject(project(files))
    const changed = second.program?.bytes.filter(
      (b, i) => b !== first.program?.bytes[i],
    )
    expect([...(changed ?? [])]).toEqual([0x2b])
  })

  it('stops at a program with a mistake, but still knows the others', () => {
    buildProject(project(CARTRIDGE))
    const r = buildProject(
      project({
        ...CARTRIDGE,
        'src/part.asm': '* = $c000\nstart: lda #oops\n',
      }),
    )
    expect(r.ok).toBe(false)
    expect(r.program).toBeNull()
    expect(r.diagnostics.map((d) => `${d.file}:${d.line}`)).toEqual([
      'src/part.asm:2',
    ])
    expect(r.definitions.some((d) => d.name === 'cold')).toBe(true)
  })

  it('says what is wrong with a line', () => {
    const problems = (list: string) =>
      buildProject(
        project({ 'game.build': list, 'a.asm': 'rts' }),
      ).diagnostics.map((d) => `${d.line}: ${d.message}`)
    expect(problems('// nothing yet\n')[0]).toContain(
      'This build list is empty',
    )
    expect(problems('a.asm\nb.asm')[0]).toContain('2: There’s no file b.asm')
    expect(problems('lib/*.asm')[0]).toContain('There’s no file lib/*.asm')
    expect(problems('-odir x')[0]).toContain('starts with the source file')
    expect(problems('a.asm -oops')[0]).toContain('-oops isn’t an option')
    expect(problems('game.build')[0]).toContain('can’t use another one')
    expect(problems('a.asm # fine\n\n  "a.asm" -odir "my files"')).toEqual([])
  })

  it('takes several files at once, with everyone’s options', () => {
    const r = buildProject(
      project(
        {
          'game.build': 'parts/?.asm -define ONE :N=2\n',
          'parts/a.asm':
            '#if ONE && TWO\n.print "a" + cmdLineVars.get("N")\n#endif',
          'parts/b.asm': '#if ONE && TWO\n.print "b"\n#endif\n rts',
          'parts/long.asm': '.print "not me"',
          'parts/x/c.asm': '.print "nor me"',
        },
        '-define TWO',
      ),
    )
    expect(r.diagnostics).toEqual([])
    expect(r.output).toEqual(['a2', 'b'])
    expect(r.program?.name).toBe('b.prg')
  })

  it('counts code that programs share once', () => {
    const r = buildProject(
      project({
        'game.build': 'a.asm\nb.asm\n',
        'lib.asm': '.const SHARED = 5\n',
        'a.asm': '#import "lib.asm"\n lda #SHARED\n',
        'b.asm': '#import "lib.asm"\n ldx #SHARED\n',
      }),
    )
    const shared = r.definitions.findIndex((d) => d.name === 'SHARED')
    expect(r.definitions.filter((d) => d.name === 'SHARED')).toHaveLength(1)
    expect(
      r.references.filter((x) => x.to === shared).map((x) => x.file),
    ).toEqual(['a.asm', 'b.asm'])
  })

  it('tells programs at the same address apart by what is there', () => {
    const r = buildProject(
      project({
        'game.build': 'a.asm\nb.asm\n',
        'a.asm': '* = $9000\n lda #1\n',
        'b.asm': '* = $9000\n ldx #1\n',
      }),
    )
    const map = new SourceMap(r.lines)
    expect(map.place(0x9000, 0xa9)?.file).toBe('a.asm')
    expect(map.place(0x9000, 0xa2)?.file).toBe('b.asm')
    expect(map.place(0x9000)?.file).toBe('b.asm')
  })
})

describe('memory past 64K', () => {
  const build = (text: string) =>
    buildProject({ main: 'a.asm', files: [{ path: 'a.asm', text }] })

  it('is there for cartridges, not for programs', () => {
    const r = build(
      '.segmentdef S [start=0, outBin="x.bin"]\n.segment S\n.fill 70000, 1\n',
    )
    expect(r.files[0].bytes.length).toBe(70000)
    expect(build('* = $fff0\n.fill 32, 1\n').ok).toBe(false)
    expect(
      build('.segmentdef S [outBin="x"]\n.segment S\n* = $7fffffff\n rts').ok,
    ).toBe(false)
  })
})
