import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import { findFile, isText } from '@/project/project'
import { applyImport, planImport } from './import-pad'
import { readPadFile } from './pad-file'
import { blankProject, withStarter } from './starter'
import type { PadMap, PadProject, PadSpriteSet } from './pad-file'

const pad = readPadFile(
  new Uint8Array(
    readFileSync(join(import.meta.dirname, '__fixtures__/every-kind.c64pad')),
  ),
)

/** A project started from a C64-Pad one, with only these assets if given. */
function start(from: PadProject, only?: Array<string>, show?: string) {
  const blank = blankProject(from)
  const plan = planImport(blank, from)
  const ids = plan.assets
    .filter((a) => !only || only.includes(a.label))
    .map((a) => a.asset.id)
  const project = withStarter(
    applyImport(blank, plan, new Set(ids)),
    from,
    show,
  )
  const main = findFile(project, 'main.asm')
  const result = buildProject(project)
  expect(result.diagnostics).toEqual([])
  return {
    project,
    text: main && isText(main) ? main.text : '',
    result,
    data: (name: string) => {
      const f = findFile(project, `every-kind/${name}`)
      return f && !isText(f) ? [...f.bytes] : []
    },
  }
}

async function run({ result }: ReturnType<typeof start>) {
  const c64 = await runPrg(result.program?.bytes ?? new Uint8Array())
  c64.frames(20)
  return (at: number, n: number) =>
    Array.from({ length: n }, (_, i) => c64.ramRead(at + i))
}

/** The part of a map that the screen has room for. */
function corner(map: PadMap, cells: Array<number>): Array<Array<number>> {
  return Array.from({ length: Math.min(25, map.height) }, (_, row) =>
    cells.slice(row * map.width, row * map.width + Math.min(40, map.width)),
  )
}
function mapCalled(label: string): PadMap {
  const plan = planImport(blankProject(pad), pad)
  const asset = plan.assets.find((a) => a.label === label)?.asset
  if (asset?.kind !== 'map') throw new Error('No such map')
  return asset
}

describe('a project started from C64-Pad', () => {
  it('has everything in it, and shows a map and sprites', async () => {
    const s = start(pad)
    expect(s.project).toMatchObject({ name: 'Every Kind', main: 'main.asm' })
    expect(s.text.match(/^#import/gm)).toHaveLength(pad.assets.length)
    const ram = await run(s)
    expect(ram(0x400, 1000)).toEqual(s.data('level-map.bin'))
    const ships = s.result.symbols.find((x) => x.name === 'ships_0')?.value ?? 0
    expect(ram(0x7f8, 3)).toEqual([0, 1, 2].map((i) => ships / 64 + i))
  })

  it.each([
    ['lines', ['_10_1', 'lines']],
    ['extended_map', ['extended', 'extended_map', 'ships']],
  ])('shows the corner of map %s', async (label, only) => {
    const s = start(pad, only)
    const map = mapCalled(label)
    const ram = await run(s)
    corner(map, s.data(`${label}-map.bin`)).forEach((cells, row) =>
      expect(ram(0x400 + row * 40, cells.length)).toEqual(cells),
    )
  })

  it('draws a bitmap map', async () => {
    const s = start(pad, ['picture', 'big_picture', 'ships'])
    const map = mapCalled('big_picture')
    const ram = await run(s)
    const at = (column: number, row: number) => row * map.width + column
    const last = [Math.min(40, map.width) - 1, Math.min(25, map.height) - 1]
    for (const [column, row] of [[0, 0], [1, 0], [0, 1], last]) {
      const tile = map.cells[at(column, row)]
      expect(ram(0x4000 + row * 320 + column * 8, 8)).toEqual([
        ...map.charset.data.subarray(tile * 8, tile * 8 + 8),
      ])
      expect(ram(0x6000 + row * 40 + column, 1)).toEqual([
        s.data('big_picture-screen.bin')[at(column, row)],
      ])
    }
  })

  it('shows chars or sprites when there is only that', async () => {
    const chars = await run(start(pad, ['tiles']))
    expect(chars(0x400, 256)).toEqual(Array.from({ length: 256 }, (_, i) => i))
    const only = start(pad, ['ships'])
    const sprites = await run(only)
    expect(sprites(0x2000, 192)).toEqual(only.data('ships.bin'))
    expect(sprites(0x7f8, 3)).toEqual([0x80, 0x81, 0x82])
    expect(start(pad, ['picture']).text).toContain('shows nothing yet')
  })

  it('shows the map that was picked, or else one with something in it', () => {
    const level = mapCalled('level')
    const empty: PadMap = {
      ...level,
      id: 'empty',
      name: 'Map 1',
      charset: { ...level.charset, id: 'none', data: new Uint8Array(2048) },
    }
    const from: PadProject = {
      ...pad,
      assets: [empty.charset, empty, ...pad.assets],
    }
    expect(start(from).text).toContain('the map "Level"')
    const lines = mapCalled('lines')
    expect(start(from, undefined, lines.id).text).toContain('the map "Lines"')
  })

  it('begins where a map has been drawn', async () => {
    const level = mapCalled('level')
    // Char 0 is made blank; only the bottom right has others.
    const data = level.charset.data.slice().fill(0, 0, 8)
    const [width, height] = [90, 60]
    const cells = Uint16Array.from({ length: width * height }, (_, i) =>
      i % width >= 45 && i >= 30 * width ? 1 + (i % 200) : 0,
    )
    const map: PadMap = {
      ...level,
      width,
      height,
      cells,
      charset: { ...level.charset, data },
    }
    const s = start({ ...pad, assets: [map.charset, map] })
    expect(s.text).toMatch(/LEFT = 45\b/)
    expect(s.text).toMatch(/TOP = 30\b/)
    const ram = await run(s)
    for (const row of [0, 24]) {
      const from = (30 + row) * width + 45
      expect(ram(0x400 + row * 40, 40)).toEqual([
        ...cells.subarray(from, from + 40),
      ])
    }
  })

  it('leaves out what there is no room for', () => {
    const level = mapCalled('level')
    const big = (id: string, height: number): PadMap => ({
      ...level,
      id,
      name: id,
      width: 200,
      height,
      cells: new Uint16Array(200 * height),
      cellColours: null,
    })
    const s = start({
      ...pad,
      assets: [
        ...pad.assets.filter((a) => a.kind !== 'map'),
        big('Huge', 200),
        big('Wide', 40),
        big('Another', 40),
      ],
    })
    expect(s.text).toContain('the map "Wide"')
    expect(s.text).toMatch(/no room for these as well:\n(\/\/ #import.*\n)+/)
    expect(s.text).toContain('// #import "every-kind/huge.asm"')
    const end = Math.max(
      ...s.result.blocks.map((b) => b.start + b.bytes.length),
    )
    expect(end).toBeLessThanOrEqual(0xd000)
  })

  it('works whatever things are called', () => {
    const ships = pad.assets.find(
      (a): a is PadSpriteSet => a.kind === 'sprites',
    )
    if (!ships) throw new Error('No sprites')
    for (const name of ['Start', 'Column', 'Tile', 'X', 'Colours', 'Main'])
      start({
        ...pad,
        assets: pad.assets.map((a) => (a === ships ? { ...ships, name } : a)),
      })
  })
})
