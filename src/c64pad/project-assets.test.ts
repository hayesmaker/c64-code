import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import { findFile, isText, setText } from '@/project/project'
import { applyImport, planImport } from './import-pad'
import { readPadFile } from './pad-file'
import { assetPaths, readAssets } from './project-assets'
import {
  blankProject,
  isStarter,
  showInMain,
  viewer,
  withStarter,
} from './starter'
import type { Project } from '@/project/project'

const pad = readPadFile(
  new Uint8Array(
    readFileSync(join(import.meta.dirname, '__fixtures__/every-kind.c64pad')),
  ),
)
const blank = blankProject(pad)
const plan = planImport(blank, pad)
const project = withStarter(
  applyImport(blank, plan, new Set(plan.assets.map((a) => a.asset.id))),
  pad,
)
const path = (label: string) => `${plan.folder}${label}.asm`
const mainOf = (p: Project) => {
  const f = findFile(p, p.main)
  return f && isText(f) ? f.text : ''
}

/** As projects were before the manifest said which charset a map uses. */
const older = (() => {
  const at = `${plan.folder}c64pad.json`
  const f = findFile(project, at)
  const manifest = JSON.parse(f && isText(f) ? f.text : '') as {
    main?: unknown
    assets: Array<{ charset?: unknown }>
  }
  delete manifest.main
  for (const a of manifest.assets) delete a.charset
  return setText(project, at, JSON.stringify(manifest))
})()

describe('C64-Pad assets in a project', () => {
  it.each([
    ['now', project],
    ['before', older],
  ])('are read back from their files, as made %s', (_, from) => {
    const [folder] = readAssets(from)
    expect(folder.name).toBe('Every Kind')
    expect(folder.assets).toHaveLength(plan.assets.length)
    for (const { asset, label } of plan.assets) {
      const read = folder.assets.find((a) => a.label === label)?.asset
      expect(read).toMatchObject({ kind: asset.kind, name: asset.name })
      if (asset.kind === 'map' && read?.kind === 'map') {
        expect([...read.cells]).toEqual([...asset.cells])
        expect(read.charset.id).toBe(asset.charset.id)
        expect(read.width).toBe(asset.width)
      }
      if (asset.kind === 'charset' && read?.kind === 'charset')
        expect(read.mode).toBe(asset.mode)
      if (asset.kind === 'sprites' && read?.kind === 'sprites')
        expect(
          read.sprites.map((s) => [
            s.multicolour,
            s.expandX,
            s.expandY,
            [...s.data],
          ]),
        ).toEqual(
          asset.sprites.map((s) => [
            s.multicolour,
            s.expandX,
            s.expandY,
            [...s.data],
          ]),
        )
    }
    expect([...assetPaths(from)].sort()).toEqual(
      plan.assets.map((a) => path(a.label)).sort(),
    )
  })

  it.each(plan.assets.map((a) => a.label))(
    'can be shown one at a time: %s',
    async (label) => {
      const { main, files, shows } = viewer(project, path(label))
      expect(findFile(project, main)).toBeUndefined()
      const r = buildProject({ main, files })
      expect(r.diagnostics).toEqual([])
      expect(shows).toMatch(/^the (map|charset|sprites) “/)
      const c64 = await runPrg(r.program?.bytes ?? new Uint8Array())
      c64.frames(20)
      expect(new Set(c64.screen()).size).toBeGreaterThan(1)
    },
  )

  it('take the place of the starter program, but not of anyone’s code', () => {
    expect(isStarter(project)).toBe(true)
    expect(isStarter(older)).toBe(false)
    expect(mainOf(project)).toContain('the map "Level"')
    const lines = showInMain(project, path('lines'))
    expect(mainOf(lines)).toContain('the map "Lines"')
    expect(isStarter(lines)).toBe(true)
    expect(buildProject(lines).diagnostics).toEqual([])
    // Looking at another part of the map isn't a change worth keeping.
    const moved = mainOf(lines).replace(/LEFT = \d+/, 'LEFT = 3')
    expect(isStarter(setText(lines, lines.main, moved))).toBe(true)
    const changed = mainOf(lines).replace('jmp *', 'jmp game')
    expect(isStarter(setText(lines, lines.main, changed))).toBe(false)
    // Adding the C64-Pad file again keeps track of it.
    const again = planImport(lines, pad)
    const updated = applyImport(lines, again, new Set([pad.assets[0].id]))
    expect(isStarter(updated)).toBe(true)
  })

  it('say why one can’t be shown', () => {
    expect(() => viewer(project, 'main.asm')).toThrow(/isn’t a C64-Pad asset/)
  })
})
