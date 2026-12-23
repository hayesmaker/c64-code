import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unzip } from '@/platform/unzip'
import { exportZip, importProject } from './archive'
import { buildScript, isBuildScript } from './build-script'
import { createProject } from './project'

const project = (files: Record<string, string>, options?: string) =>
  createProject({
    name: 'Game',
    main: 'game.build',
    options,
    files: Object.entries(files).map(([path, text]) => ({ path, text })),
  })

const LIST = `// levels first
src/levels/*.asm -odir build/levels
src/my*/it's ?.asm
odd.asm -symbolfile
game.asm -odir build -libdir . -libdir "my libs" -define FAST :NAME="a b"
`.replace("src/my*/it's ?.asm", `"src/my parts/it's ?.asm"`)

const FILES = {
  'game.build': LIST,
  'src/levels/a.asm': '',
  'src/levels/b.asm': '',
  "src/my parts/it's 1.asm": '',
  'odd.asm': '',
  'game.asm': '',
}

/** Run a script with something in place of Java that writes down its options. */
function run(files: Record<string, string>, script: string) {
  const top = join(mkdtempSync(join(tmpdir(), 'c64-code-')), 'my game')
  const put = (path: string, text: string, mode?: number) => {
    mkdirSync(dirname(join(top, path)), { recursive: true })
    writeFileSync(join(top, path), text, { mode })
  }
  for (const [path, text] of Object.entries(files)) put(path, text)
  put('build.sh', script)
  put('KickAss.jar', '')
  put(
    'bin/java',
    '#!/bin/sh\nprintf "%s|" "$@" >> "$LOG"\necho >> "$LOG"\n',
    0o755,
  )
  const log = join(top, 'log')
  execFileSync('sh', [join(top, 'build.sh')], {
    cwd: tmpdir(),
    env: { PATH: `${top}/bin:${process.env.PATH ?? ''}`, LOG: log },
  })
  return readFileSync(log, 'utf8').replaceAll(top, 'TOP').trim().split('\n')
}

describe('build.sh', () => {
  it('runs KickAssembler for every line of the build list', () => {
    const script = buildScript(project(FILES, '-define ALL'))
    expect(script?.path).toBe('build.sh')
    const jar = '-jar|TOP/KickAss.jar|'
    expect(run(FILES, script?.text ?? '')).toEqual([
      `${jar}src/levels/a.asm|-odir|TOP/build/levels|-define|ALL|`,
      `${jar}src/levels/b.asm|-odir|TOP/build/levels|-define|ALL|`,
      `${jar}src/my parts/it's 1.asm|-odir|TOP/src/my parts|-define|ALL|`,
      `${jar}odd.asm|-odir|TOP|-symbolfile|-define|ALL|`,
      `${jar}game.asm|-odir|TOP/build|-define|ALL|-define|FAST|-libdir|TOP|-libdir|TOP/my libs|:NAME=a b|`,
    ])
  })

  it('is only for a build list that works', () => {
    expect(buildScript(createProject({ name: 'One' }))).toBeUndefined()
    expect(buildScript(project({ 'game.build': 'no.asm' }))).toBeUndefined()
  })

  it('is in the zip, ready to run, and not in the project after importing it', async () => {
    const zip = exportZip(project(FILES))
    const names = (await unzip(zip)).map((f) => f.path)
    expect(names.filter((n) => n === 'build.sh')).toHaveLength(1)
    const view = new DataView(zip.buffer)
    const modes = names.map(() => 0)
    for (let at = 0, i = 0; at < zip.length - 4; at++)
      if (view.getUint32(at, true) === 0x02014b50)
        modes[i++] = view.getUint32(at + 38, true) >>> 16
    expect(modes[names.indexOf('build.sh')]).toBe(0o100755)
    expect(modes[names.indexOf('game.asm')]).toBe(0)

    const back = await importProject('x', [{ path: 'Game.zip', bytes: zip }])
    expect(back.files).toEqual(project(FILES).files)
  })

  it('leaves the project’s own build.sh alone', async () => {
    const own = { ...FILES, 'build.sh': '#!/bin/sh\necho mine\n' }
    const p = project(own)
    expect(buildScript(p)?.path).toBe('build-game.sh')
    const files = await unzip(exportZip(p))
    const text = (path: string) =>
      new TextDecoder().decode(files.find((f) => f.path === path)?.bytes)
    expect(text('build.sh')).toBe(own['build.sh'])
    expect(isBuildScript({ path: 'x.sh', text: text('build-game.sh') })).toBe(
      true,
    )
  })
})
