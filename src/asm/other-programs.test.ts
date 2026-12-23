import { describe, expect, it } from 'vitest'
import { changed, planRename, renamed } from '@/editor/rename'
import { buildProject } from './build'
import { OtherPrograms, findPrograms } from './other-programs'

const files = (all: Record<string, string>) =>
  Object.entries(all).map(([path, text]) => ({ path, text }))

const PROJECT = {
  'main.asm': '#import "lib.asm"\n* = $1000\nstart: jmp wait\n',
  'lib.asm': '* = $2000\nwait: rts\n',
  'intro.asm': '#import "lib.asm"\n* = $3000\nintro: jsr wait\n lda #oops\n',
  'part.asm': ' lda notHere // * = $1000\n',
  'notes.txt': '* = $1000\n',
}

const build = (all: Record<string, string>, others = Infinity) =>
  buildProject({ main: 'main.asm', files: files(all), others })

describe('the other programs of a project', () => {
  it('are the files nothing imports that say where their code goes', () => {
    expect(findPrograms(files(PROJECT), 'main.asm')).toEqual(['intro.asm'])
    expect(findPrograms(files(PROJECT), 'intro.asm')).toEqual(['main.asm'])
    const starts = (text: string) =>
      findPrograms(files({ 'a.asm': text }), 'main.asm').length === 1
    expect(starts(':BasicUpstart2(x)')).toBe(true)
    expect(starts('  .pc = $1000 "Main"')).toBe(true)
    expect(starts('/*\n* = $1000\n*/\n nop')).toBe(false)
    expect(starts('.macro Wait() { nop }')).toBe(false)
  })

  it('are checked, and don’t stop the main one', () => {
    const r = build(PROJECT)
    expect(r.ok).toBe(true)
    expect(r.program?.name).toBe('main.prg')
    expect(r.diagnostics).toMatchObject([
      { file: 'intro.asm', line: 4, program: 'intro.asm' },
    ])
    expect(r.others).toMatchObject({
      programs: [{ path: 'intro.asm', ok: false }],
      left: 0,
    })
    // Only the main one's: these are for the debugger.
    expect(r.lines.some((l) => l.file === 'intro.asm')).toBe(false)
    expect(r.symbols.some((s) => s.name === 'intro')).toBe(false)
    expect(r.definitions.some((d) => d.name === 'intro')).toBe(true)
  })

  it('tell of a mistake in a shared file once', () => {
    const r = build({
      ...PROJECT,
      'lib.asm': '* = $2000\nwait: lda nope\n',
      'intro.asm': '#import "lib.asm"\n* = $3000\n nop\n',
    })
    expect(r.diagnostics).toHaveLength(1)
    expect(r.diagnostics[0].program).toBeUndefined()
  })

  it('only tell of a missing file, not of all that was in it', () => {
    const r = build({
      ...PROJECT,
      'intro.asm': '#import "made.sym"\n* = $3000\n lda a\n lda b\n',
    })
    expect(r.diagnostics.map((d) => d.missing)).toEqual(['made.sym'])
  })

  it('are only looked at when asked', () => {
    const r = buildProject({ main: 'main.asm', files: files(PROJECT) })
    expect(r.diagnostics).toEqual([])
    expect(r.others).toBeUndefined()
  })

  it('are done a few at a time when there are many', () => {
    const many = {
      'main.asm': '* = $1000\n nop\n',
      ...Object.fromEntries(
        Array.from({ length: 3 }, (_, i) => [`p${i}.asm`, `* = $1000\n nop\n`]),
      ),
    }
    const all = files(many)
    const readFile = (path: string) => {
      const text = (many as Partial<Record<string, string>>)[path]
      return text === undefined ? undefined : new TextEncoder().encode(text)
    }
    const main = build(many)
    const checker = new OtherPrograms()
    const left = Array.from(
      { length: 4 },
      () =>
        checker.check(
          {
            main: 'main.asm',
            files: all,
            readFile,
            options: { defines: [], libDirs: [], vars: {} },
            time: -1,
          },
          main,
        ).others.left,
    )
    expect(left).toEqual([2, 1, 0, 0])
  })

  it('have a shared name renamed in them too', () => {
    const before = {
      ...PROJECT,
      'intro.asm': '#import "lib.asm"\n* = $3000\nintro: jsr wait\n',
    }
    const built = build(before)
    const plan = planRename({ files: files(before) }, built, {
      file: 'lib.asm',
      line: 2,
      col: 1,
    })
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.places.map((p) => p.file).sort()).toEqual([
      'intro.asm',
      'lib.asm',
      'main.asm',
    ])
    const rename = (to: string) => {
      const next = renamed(files(before), plan.places, 'wait', to)
      const after = buildProject({
        main: 'main.asm',
        files: next,
        others: Infinity,
      })
      return changed(built, after, plan.places, 'wait', to)
    }
    expect(rename('pause')).toBeUndefined()
    // Taken in the other program only
    expect(rename('intro')).toBeDefined()
  })
})
