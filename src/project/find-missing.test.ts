import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { foldersWith, withLibDir } from './find-missing'

const files = [
  'src/map/ZM.asm',
  'build/map/consts.asm',
  'src/lib/consts.asm',
  'my_consts.asm',
  'tools/pack/src/unpack.asm',
].map((path) => ({ path, text: '' }))

describe('a file that can’t be found', () => {
  it('is looked for in the rest of the project, nearest first', () => {
    const folders = (name: string) =>
      foldersWith({ files }, name, 'src/map/ZM.asm')
    expect(folders('consts.asm')).toEqual(['src/lib', 'build/map'])
    expect(folders('pack/src/unpack.asm')).toEqual(['tools'])
    expect(folders('./unpack.asm')).toEqual(['tools/pack/src'])
    expect(folders('nowhere.asm')).toEqual([])
  })

  it('is found once its folder is in the options', () => {
    for (const code of [
      '#import "it.asm"',
      '.import source "it.asm"',
      '.import binary "it.asm"',
      '.var d = LoadBinary("it.asm")',
      '.macro M() { .import binary "it.asm" }\nM()',
    ]) {
      const project = {
        main: 'src/a.asm',
        files: [
          { path: 'src/a.asm', text: code },
          { path: 'my files/it.asm', text: ' nop' },
        ],
      }
      const [problem] = buildProject(project).diagnostics
      expect(problem.missing, code).toBe('it.asm')
      const [folder] = foldersWith(project, 'it.asm', problem.file)
      const options = withLibDir('-define A', folder)
      expect(options).toBe('-define A -libdir "my files"')
      expect(buildProject({ ...project, options }).ok, code).toBe(true)
    }
  })

  it('isn’t added twice', () => {
    expect(withLibDir('', 'lib')).toBe('-libdir lib')
    expect(withLibDir('-libdir lib', 'lib')).toBe('-libdir lib')
    expect(withLibDir('', 'say "hi"')).toBe(`-libdir 'say "hi"'`)
  })
})
