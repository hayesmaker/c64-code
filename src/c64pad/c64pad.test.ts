import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildProject, runnable } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import { crc32 } from '@/platform/zip'
import {
  createProject,
  deleteFile,
  findFile,
  isText,
  renameFile,
  setText,
} from '@/project/project'
import { readPadFile } from './pad-file'
import { applyImport, planImport } from './import-pad'
import type { Project } from '@/project/project'

// Made by C64-Pad's own code: scripts/c64pad-conformance.mjs --update
const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, '__fixtures__', name))
const file = new Uint8Array(fixture('every-kind.c64pad'))
const pad = readPadFile(file)

type Raw = Record<string, unknown>
interface RawProject extends Raw {
  spriteSets: Array<Raw>
  charsets: Array<Raw>
  maps: Array<Raw>
}

/** The same file after a change in C64-Pad. */
function changed(change: (p: RawProject, file: Raw) => void) {
  const raw = JSON.parse(new TextDecoder().decode(file)) as Raw
  change(raw.project as RawProject, raw)
  return new TextEncoder().encode(JSON.stringify(raw))
}

function addAll(p: Project, from = pad, only?: Array<string>): Project {
  const plan = planImport(p, from)
  const ids = plan.assets
    .filter((a) => !only || only.includes(a.label))
    .map((a) => a.asset.id)
  return applyImport(p, plan, new Set(ids))
}

const blank = createProject({ name: 'Game' })
const textOf = (p: Project, path: string) => {
  const f = findFile(p, path)
  return f && isText(f) ? f.text : undefined
}
const states = (p: Project, from = pad) =>
  Object.fromEntries(planImport(p, from).assets.map((a) => [a.label, a.state]))

describe('files from C64-Pad', () => {
  it('have the same bytes as its own exports', () => {
    const want = JSON.parse(fixture('every-kind.json').toString()) as unknown
    const got = addAll(blank).files.flatMap((f) =>
      isText(f) ? [] : [[f.path, [f.bytes.length, crc32(f.bytes)]]],
    )
    expect(Object.fromEntries(got)).toEqual(want)
  })

  it('can all be used in one program', () => {
    const p = addAll(blank)
    const all = planImport(p, pad).assets.map((a) => a.files[0].path)
    const main = `* = $1000\n${all.map((f) => `#import "${f}"\n`).join('')}`
    expect(buildProject(setText(p, 'main.asm', main)).diagnostics).toEqual([])
  })

  it('say how to show them, in code that works', async () => {
    const p = addAll(blank, pad, ['tiles', 'level', 'ships'])
    const example = (path: string) =>
      (textOf(p, path) ?? '')
        .split('\n')
        .filter((l) => /^\/\/( {3,}|\s*!:)/.test(l))
        .map((l) => l.slice(2))
        .filter((l) => !/\* =|#import|\+ column/.test(l))
        .join('\n')
    const code = ['tiles', 'level', 'ships']
      .map((l) => example(`every-kind/${l}.asm`))
      .join('\n')
    expect(code).toMatch(/bne !-/)
    const main = `BasicUpstart2(start)
start:
${code}
    jmp *
* = $2000
#import "every-kind/tiles.asm"
#import "every-kind/ships.asm"
* = $4000
#import "every-kind/level.asm"
`
    const r = buildProject(setText(p, 'main.asm', main))
    expect(r.diagnostics).toEqual([])
    const c64 = await runPrg(runnable(r.program?.bytes ?? new Uint8Array()).prg)
    c64.frames(60)
    const bytes = (path: string) => {
      const f = findFile(p, path)
      return f && !isText(f) ? [...f.bytes] : []
    }
    const ram = (at: number, n: number) =>
      Array.from({ length: n }, (_, i) => c64.ramRead(at + i))
    expect(ram(0x400, 1000)).toEqual(bytes('every-kind/level-map.bin'))
    expect(ram(0x7f8, 1)[0] * 64).toBe(
      r.symbols.find((s) => s.name === 'ships_0')?.value,
    )
  })
})

describe('labels', () => {
  it('are C64-Pad’s, made different where two would clash', () => {
    expect(planImport(blank, pad).assets.map((a) => a.label)).toEqual([
      'ships',
      'tiles',
      '_10_1',
      'extended',
      'picture',
      'level',
      'tiles_map',
      'extended_map',
      'lines',
      'big_picture',
    ])
  })

  it('stay the same when things are renamed or added in C64-Pad', () => {
    const p = addAll(blank)
    const later = readPadFile(
      changed((raw) => {
        raw.charsets[0].name = 'Island'
        raw.maps[0].name = 'Tiles'
        raw.spriteSets.unshift({
          ...raw.spriteSets[0],
          id: 'another',
          name: 'Ships',
        })
      }),
    )
    const labels = planImport(p, later).assets.map((a) => a.label)
    expect(labels.slice(0, 3)).toEqual(['ships_sprites', 'ships', 'tiles'])
    expect(labels).toContain('level')
  })

  it('are never an instruction', () => {
    const named = readPadFile(changed((raw) => (raw.maps[0].name = 'Inc')))
    expect(planImport(blank, named).assets.map((a) => a.label)).toContain(
      'inc_map',
    )
  })
})

describe('adding a C64-Pad project again', () => {
  const recoloured = readPadFile(
    changed((raw) => (raw.spriteSets[0].multicolor1 = 5)),
  )

  it('changes only what changed, and never the code', () => {
    const p = setText(addAll(blank), 'main.asm', '// mine')
    expect(new Set(Object.values(states(p)))).toEqual(new Set(['same']))
    const now = states(p, recoloured)
    expect(now.ships).toBe('changed')
    expect(Object.values(now).filter((s) => s !== 'same')).toHaveLength(1)
    const after = addAll(p, recoloured)
    expect(textOf(after, 'every-kind/ships.asm')).toMatch(/ships_mc1 = 5 /)
    expect(textOf(after, 'main.asm')).toBe('// mine')
    expect(after.files).toHaveLength(p.files.length)
  })

  it('finds them after the folder has moved', () => {
    let p = addAll(blank, pad, ['ships'])
    for (const f of p.files)
      if (f.path !== p.main)
        p = renameFile(p, f.path, f.path.replace('every-kind', 'gfx/pad'))
    const plan = planImport(p, recoloured)
    expect(plan.folder).toBe('gfx/pad/')
    expect(addAll(p, recoloured, ['ships']).files).toHaveLength(p.files.length)
  })

  it('knows which were left out, deleted, or changed by hand', () => {
    let p = addAll(blank, pad, ['ships', 'level'])
    expect(states(p)).toMatchObject({ ships: 'same', tiles: 'new' })
    p = deleteFile(p, 'every-kind/level.asm')
    p = setText(p, 'every-kind/ships.asm', '// my change')
    const { assets } = planImport(p, recoloured)
    const by = (label: string) => assets.find((a) => a.label === label)
    expect(by('level')?.state).toBe('new')
    expect(by('ships')).toMatchObject({ state: 'changed', edited: true })
  })

  it('keeps what C64-Pad has deleted', () => {
    const p = addAll(blank)
    const later = readPadFile(changed((raw) => raw.maps.shift()))
    expect(planImport(p, later).gone).toEqual(['level'])
    const after = addAll(p, later)
    expect(findFile(after, 'every-kind/level.asm')).toBeDefined()
    // …and still knows it, should it come back
    expect(states(after)).toMatchObject({ level: 'same' })
  })
})

it('puts them by the main file, in a folder of their own', () => {
  let p = createProject({
    name: 'G',
    files: [
      { path: 'src/main.asm', text: '' },
      { path: 'src/every-kind/mine.asm', text: '' },
    ],
  })
  p = addAll(p, pad, ['ships'])
  expect(textOf(p, 'src/every-kind-2/ships.asm')).toContain(
    '#import "every-kind-2/ships.asm"',
  )
})

describe('reading .c64pad files', () => {
  it('reads old ones, from before attributes, bitmaps and big maps', () => {
    const old = readPadFile(
      changed((raw, whole) => {
        whole.version = raw.version = 1
        raw.charsets = raw.charsets.slice(1, 2)
        for (const c of raw.charsets) {
          delete c.attributes
          delete c.attributeNames
          delete c.screenColors
        }
        raw.maps = [
          {
            ...raw.maps[3],
            width: 3,
            height: 1,
            cells: { $bytes: btoa('\x01\x02\xff') },
            cellColors: undefined,
          },
        ]
      }),
    )
    const map = old.assets.find((a) => a.kind === 'map')
    expect([...(map?.cells ?? [])]).toEqual([1, 2, 255])
  })

  it.each([
    ['not JSON', new TextEncoder().encode('hello'), /not a C64-Pad project/],
    ['other JSON', new TextEncoder().encode('{}'), /not a C64-Pad project/],
    ['a newer version', changed((raw) => (raw.version = 6)), /newer C64-Pad/],
    [
      'a missing charset',
      changed((raw) => raw.charsets.shift()),
      /damaged \(Level has no charset\)/,
    ],
    [
      'short sprites',
      changed((raw) => {
        const sprites = raw.spriteSets[0].sprites as Array<Raw>
        sprites[0].data = { $bytes: 'AAAA' }
      }),
      /damaged \(pixels of Ship 0\)/,
    ],
    [
      'broken base64',
      changed((raw) => (raw.maps[0].cells = { $words: '!!' })),
      /not a C64-Pad project|damaged/,
    ],
  ])('says what is wrong with %s', (_, contents, message) => {
    expect(() => readPadFile(contents)).toThrow(message)
  })
})
