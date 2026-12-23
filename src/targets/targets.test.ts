import { describe, expect, it } from 'vitest'
import { crc32 } from '@/platform/zip'
import { buildProject, isCartridge, runnable } from '@/asm/build'
import {
  createProject,
  findFile,
  isText,
  renameFile,
  setText,
} from '@/project/project'
import { exportZip, importProject } from '@/project/archive'
import { firstProgram, imageKind } from './images'
import {
  TARGETS,
  currentTarget,
  followRename,
  programsFor,
  setTarget,
} from './targets'
import type { Project } from '@/project/project'
import type { TargetId } from './sources'

const blank = createProject({ name: 'Été: my “game”' })
const paths = (p: Project) => p.files.map((f) => f.path)
const textOf = (p: Project, path: string) => {
  const f = findFile(p, path)
  return f && isText(f) ? f.text : ''
}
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

describe('targets', () => {
  const plain = build(blank).bytes

  it.each(TARGETS.map((t) => [t.id, t.extension] as const))(
    'makes a %s that is called %s',
    (id, extension) => {
      const { project } = setTarget(blank, id)
      expect(currentTarget(project)).toEqual({ id, program: 'main.asm' })
      const { name, bytes } = build(project)
      expect(name.endsWith(extension)).toBe(true)
      if (extension === '.prg') expect(bytes).toEqual(plain)
      else if (extension === '.crt') expect(isCartridge(bytes)).toBe(true)
      else {
        expect(`.${imageKind(bytes)}`).toBe(extension)
        expect(firstProgram(bytes)).toEqual(plain)
      }
    },
  )

  it('says so when a program can’t go on a cartridge', () => {
    const problems = (id: TargetId, end: string) =>
      buildProject(setTarget(big(end), id).project).diagnostics.map(
        (d) => d.message,
      )
    expect(problems('cart16k', '$a100').join()).toContain('before $a000')
    expect(problems('cart8k', '$7000').join()).toContain('too big')
    const noStart = setText(blank, 'main.asm', '* = $0801\n rts\n .fill 20, 0')
    expect(
      buildProject(setTarget(noStart, 'ocean').project).diagnostics[0].message,
    ).toContain('BasicUpstart2')
  })

  // npm run conformance compares them with KickAssembler's
  it('makes the same bytes as before', () => {
    const sums = Object.fromEntries(
      TARGETS.filter((t) => t.id !== 'prg').map((t) => [
        t.id,
        crc32(build(setTarget(blank, t.id).project).bytes).toString(16),
      ]),
    )
    expect(sums).toMatchSnapshot()
  })
})

describe('changing target', () => {
  it('leaves nothing behind, and goes back to a plain program', () => {
    let p = blank
    for (const t of TARGETS) {
      const next = setTarget(p, t.id)
      expect(next.kept).toEqual([])
      p = next.project
      expect(paths(p)).toEqual(
        t.id === 'prg'
          ? ['main.asm']
          : [`${t.id}.asm`, `${t.id}.build`, 'main.asm'].sort(),
      )
    }
    expect(setTarget(p, 'prg').project.main).toBe('main.asm')
    expect(paths(setTarget(p, 'prg').project)).toEqual(['main.asm'])
  })

  it('keeps what someone changed, and picks it up again', () => {
    const ocean = setTarget(blank, 'ocean').project
    const mine = `${textOf(ocean, 'ocean.asm')}// mine\n`
    const { project, kept } = setTarget(
      setText(ocean, 'ocean.asm', mine),
      'd64',
    )
    expect(kept).toEqual(['ocean.asm'])
    expect(paths(project)).toEqual([
      'd64.asm',
      'd64.build',
      'main.asm',
      'ocean.asm',
    ])
    const back = setTarget(project, 'ocean').project
    expect(textOf(back, 'ocean.asm')).toBe(mine)
    expect(paths(back)).toEqual(['main.asm', 'ocean.asm', 'ocean.build'])
    // Left over, it isn't taken for a program that needs checking
    const plain = setTarget(back, 'prg').project
    expect(paths(plain)).toEqual(['main.asm', 'ocean.asm'])
    expect(
      buildProject({ ...plain, others: Infinity }).others?.programs,
    ).toEqual([])
  })

  it('is still known when its source is written all over again', () => {
    const p = setTarget(blank, 'd64').project
    const mine = '.disk [filename="mine.d64"] {}\n'
    const next = setText(p, 'd64.asm', mine)
    expect(currentTarget(next)).toEqual(currentTarget(p))
    const { project, kept } = setTarget(next, 'prg')
    expect(kept).toEqual(['d64.asm'])
    expect(paths(project)).toEqual(['d64.asm', 'main.asm'])
  })

  it('leaves a build list that was here already alone', () => {
    const p = createProject({
      name: 'Own',
      main: 'mine.build',
      files: [
        { path: 'mine.build', text: 'src/game.asm -odir out\n' },
        { path: 'src/game.asm', text: 'BasicUpstart2(s)\ns: rts\n' },
        { path: 'd64.asm', text: '* = $1000\n rts\n' },
      ],
    })
    expect(currentTarget(p).id).toBeUndefined()
    expect(programsFor(p)).toContain('src/game.asm')
    const { project, kept } = setTarget(p, 'd64', { program: 'src/game.asm' })
    expect(kept).toEqual([])
    expect(project.main).toBe('d64.build')
    expect(paths(project)).toContain('d64-2.asm')
    expect(textOf(project, 'mine.build')).toBe(textOf(p, 'mine.build'))
    build(project)
  })

  it('follows a file’s new name', () => {
    const p = setTarget(blank, 'tap').project
    const rename = (q: Project, from: string, to: string) =>
      followRename(renameFile(q, from, to), from, to)
    const q = rename(
      rename(p, 'main.asm', 'src/my game.asm'),
      'tap.asm',
      'cassette.asm',
    )
    expect(currentTarget(q)).toEqual({ id: 'tap', program: 'src/my game.asm' })
    expect(build(q).bytes).toEqual(build(p).bytes)
    // They still count as unchanged
    expect(setTarget(q, 'prg').kept).toEqual([])
  })

  it('is still known after an export', async () => {
    const p = setTarget(blank, 'easyflash').project
    const back = await importProject('x', [
      { path: 'x.zip', bytes: exportZip(p) },
    ])
    expect(currentTarget(back)).toEqual(currentTarget(p))
  })
})

describe('firstProgram', () => {
  const disk = (files: string) =>
    build(
      createProject({
        name: 'D',
        files: [
          {
            path: 'main.asm',
            text: `.disk [filename="d.d64"] {${files}}
.segmentdef A [start=$c000]
.segment A
  .fill 3000, i * 3
`,
          },
        ],
      }),
    ).bytes

  it('skips what isn’t a program', () => {
    const found = firstProgram(
      disk(`[name="----", type="rel"], [name="NOTES", type="seq", segments="A"],
        [name="GAME", type="prg<", segments="A"]`),
    )
    expect(found?.length).toBe(3002)
    expect(found && [...found.subarray(0, 4)]).toEqual([0, 0xc0, 0, 3])
    expect(found && runnable(found).sys).toBe(0xc000)
  })

  it('has nothing for an empty or a damaged disk', () => {
    expect(firstProgram(disk(''))).toBeUndefined()
    const round = disk('[name="A", type="prg", segments="A"]')
    round.set([1, 0], 0)
    expect(firstProgram(round)?.length).toBeGreaterThan(0)
    expect(firstProgram(new Uint8Array(10))).toBeUndefined()
  })
})
