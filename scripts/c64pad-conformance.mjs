// Compare the files we make from C64-Pad projects with C64-Pad's own exports,
// and assemble every one, and the programs that new projects start with, with
// KickAssembler and with our assembler.
//
//   npm run c64pad-conformance [-- some.c64pad …]
//   npm run c64pad-conformance -- --update   also rewrite the unit tests' fixture
//
// Needs the C64-Pad source next to this repo (or C64PAD=/path/to/c64-pad), and
// KickAss.jar as in conformance.mjs. Always checks a project made here that
// has something of every kind. Only reads the C64-Pad source.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { crc32 } from 'node:zlib'
import { build } from 'vite'

const run = promisify(execFile)
const repo = join(import.meta.dirname, '..')
const pad = process.env.C64PAD ?? join(repo, '../c64-pad')
const jar = process.env.KICKASS ?? join(repo, '../KickAssembler/KickAss.jar')
const cache = join(repo, 'node_modules/.cache/c64pad-conformance')
const fixtures = join(repo, 'src/c64pad/__fixtures__')
const args = process.argv.slice(2)
const update = args.includes('--update')

for (const needed of [join(pad, 'src/export/chars.ts'), jar])
  if (!existsSync(needed)) {
    console.error(`Not found: ${needed}`)
    process.exit(2)
  }

/** Several modules of one app as one bundle. */
async function bundle(name, root, files) {
  const entry = join(cache, `${name}-entry.js`)
  mkdirSync(cache, { recursive: true })
  writeFileSync(
    entry,
    files
      .map((f) => `export * from ${JSON.stringify(join(root, f))}\n`)
      .join(''),
  )
  await build({
    root: cache,
    configFile: false,
    logLevel: 'error',
    publicDir: false,
    resolve: { alias: { '@': join(root, 'src') } },
    build: {
      lib: { entry, formats: ['es'], fileName: name },
      outDir: join(cache, 'bundle'),
      emptyOutDir: false,
      minify: false,
    },
  })
  return import(pathToFileURL(join(cache, `bundle/${name}.js`)).href)
}

const [theirs, ours] = await Promise.all([
  bundle('pad', pad, [
    'src/c64/project.ts',
    'src/c64/sprite.ts',
    'src/c64/sprite-set.ts',
    'src/c64/charset.ts',
    'src/c64/charmap.ts',
    'src/export/sprites.ts',
    'src/export/kickass-bundle.ts',
    'src/export/chars.ts',
    'src/storage/project-file.ts',
  ]),
  bundle('code', repo, [
    'src/c64pad/pad-file.ts',
    'src/c64pad/import-pad.ts',
    'src/c64pad/starter.ts',
    'src/project/project.ts',
    'src/asm/assembler.ts',
  ]),
])

/** A project with something of every kind, the same each time. */
function sample() {
  const fill = (n, f) => Uint8Array.from({ length: n }, (_, i) => f(i) & 255)
  const sprite = (i, more) =>
    theirs.createSprite({
      id: `sprite-${i}`,
      name: `Ship ${i}`,
      color: (i * 3) & 15,
      data: fill(63, (k) => k * 7 + i * 31),
      ...more,
    })
  const charset = (id, name, mode, size, more) =>
    theirs.createCharset({
      id,
      name,
      mode,
      data: fill(size * 8, (k) => k * 5 + (k >> 8)),
      colors: fill(size, (k) => k % 16),
      screenColors: fill(size, (k) => k * 11),
      ...more,
    })
  const map = (id, name, charsetId, width, height, codes, more) =>
    theirs.createCharmap({
      id,
      name,
      charsetId,
      width,
      height,
      cells: Uint16Array.from(
        { length: width * height },
        (_, i) => (i * 37) % codes,
      ),
      ...more,
    })
  const names = ['', 'Solid', 'Ladder', '', 'solid!']
  const date = new Date('2026-12-22T00:00:00Z')
  return theirs.createProject(
    {
      id: 'every-kind',
      name: 'Every Kind',
      spriteSets: [
        theirs.createSpriteSet({
          id: 'set',
          name: 'Ships',
          multicolor1: 2,
          multicolor2: 7,
          sprites: [
            sprite(0, { overlayId: 'sprite-1' }),
            sprite(1, { mode: 'hires', expandX: true }),
            sprite(2, { expandY: true }),
          ],
          animations: [
            {
              id: 'a1',
              name: 'Fly',
              frames: ['sprite-1', 'sprite-2'],
              speed: 5,
              mode: 'loop',
            },
            {
              id: 'a2',
              name: 'Turn',
              frames: ['sprite-0', 'sprite-2', 'sprite-1'],
              speed: 8,
              mode: 'pingpong',
            },
          ],
        }),
      ],
      charsets: [
        charset('mc', 'Tiles', 'multicolor', 256, {
          attributes: fill(256, (k) => (k % 9 === 0 ? 4 : k % 3)),
          attributeNames: names,
        }),
        charset('hires', '10-1', 'hires', 256),
        charset('ecm', 'Extended', 'ecm', 256, {
          attributes: fill(256, (k) => k % 5),
        }),
        charset('wide', 'Picture', 'bitmap', 300, {
          attributes: fill(300, (k) => k % 7),
        }),
      ],
      maps: [
        map('level', 'Level', 'mc', 40, 25, 256),
        // The same name as its charset
        map('tiles', 'Tiles', 'mc', 7, 3, 256),
        map('ecm-map', 'Extended map', 'ecm', 10, 26, 256),
        map('hires-map', 'Lines', 'hires', 40, 2, 256),
        map('wide-map', 'Big picture', 'wide', 40, 25, 300, {
          cellColors: fill(3000, (k) => (k % 4 ? 255 : k % 16)),
        }),
      ],
    },
    date,
  )
}

/** C64-Pad's own .bin files for an asset, by the end of their name. */
function exported(project, id) {
  const set = project.spriteSets.find((s) => s.id === id)
  if (set) return { '.bin': theirs.exportSpritesBin(set) }
  const charset = project.charsets.find((c) => c.id === id)
  const map = project.maps.find((m) => m.id === id)
  const cs = charset ?? project.charsets.find((c) => c.id === map.charsetId)
  const bins = charset
    ? theirs.charsetBins(charset, '')
    : theirs.mapBins(map, cs, '', {
        colours: true,
        attributes: theirs.hasAttributes(cs),
      })
  return Object.fromEntries(bins.map((b) => [b.name, b.data()]))
}

const same = (a, b) => Buffer.from(a).equals(Buffer.from(b))
const jobs = []

function check(name, bytes) {
  const problems = []
  const project = theirs.importProjectFile(new TextDecoder().decode(bytes))
  const mine = ours.readPadFile(bytes)
  const empty = ours.createProject({ name: 'Test' })
  const plan = ours.planImport(empty, mine)
  const everything = new Set(plan.assets.map((a) => a.asset.id))
  const full = ours.applyImport(empty, plan, everything)
  const dir = join(
    cache,
    'work',
    basename(name, '.c64pad').replace(/\W+/g, '-'),
  )
  for (const f of full.files) {
    mkdirSync(dirname(join(dir, f.path)), { recursive: true })
    writeFileSync(join(dir, f.path), f.text ?? f.bytes)
  }
  let count = 0
  const sums = {}
  for (const { asset, label, files } of plan.assets) {
    const [asm, ...data] = files
    const want = exported(project, asset.id)
    const got = Object.fromEntries(
      data.map((f) => [basename(f.path).slice(label.length), f.bytes]),
    )
    for (const end of new Set([...Object.keys(want), ...Object.keys(got)])) {
      count++
      if (!want[end] || !got[end] || !same(want[end], got[end]))
        problems.push(`${label}${end} is not what C64-Pad exports`)
    }
    for (const f of data) sums[f.path] = [f.bytes.length, crc32(f.bytes)]
    // Everything it defines, as KickAssembler sees it.
    const main = `test-${label}.asm`
    const names = [...asm.text.matchAll(/^(?:\.label )?(\w+)(?: =|:$)/gm)]
    const text = [
      '* = $1000',
      ...names.map(([, n]) => `    .word ${n}`),
      `* = $2000`,
      `#import "${asm.path}"`,
      '',
    ].join('\n')
    writeFileSync(join(dir, main), text)
    jobs.push({ name: `${name}: ${label}`, dir, main, project: full, text })
  }
  // The program a new project starts with: for everything, then for each asset
  // by itself, and each map with its charset and all sprites.
  const sprites = plan.assets.filter((a) => a.asset.kind === 'sprites')
  const choices = plan.assets.flatMap((a) => {
    const { charset } = a.asset
    const own = plan.assets.filter((x) => charset && x.asset.id === charset.id)
    return [[a], ...(own.length ? [[a, ...own, ...sprites]] : [])]
  })
  ;[plan.assets, ...choices].forEach((chosen, i) => {
    const blank = ours.blankProject(mine)
    const ids = new Set(chosen.map((a) => a.asset.id))
    const started = ours.withStarter(
      ours.applyImport(blank, ours.planImport(blank, mine), ids),
      mine,
    )
    const main = `start-${i}.asm`
    const { text } = ours.findFile(started, 'main.asm')
    writeFileSync(join(dir, main), text)
    const labels = i ? chosen.map((a) => a.label).join(', ') : 'everything'
    const of = `${name}: starting with ${labels}`
    jobs.push({ name: of, dir, main, project: started, text })
  })
  return { problems, count, plan, sums }
}

const inputs = args
  .filter((a) => !a.startsWith('--'))
  .map((f) => ({ name: basename(f), bytes: new Uint8Array(readFileSync(f)) }))
const made = new TextEncoder().encode(theirs.exportProjectFile(sample()))
let bad = 0
for (const { name, bytes } of [
  { name: 'every-kind.c64pad', bytes: made },
  ...inputs,
]) {
  const { problems, count, plan, sums } = check(name, bytes)
  bad += problems.length
  console.log(
    `${problems.length ? 'BAD ' : 'same'} ${name}: ${plan.assets.length} assets, ${count} data files`,
  )
  problems.forEach((p) => console.log(`       ${p}`))
  if (update && name === 'every-kind.c64pad') {
    mkdirSync(fixtures, { recursive: true })
    writeFileSync(join(fixtures, name), bytes)
    writeFileSync(
      join(fixtures, 'every-kind.json'),
      `${JSON.stringify(sums, null, 2)}\n`,
    )
  }
}

let next = 0
let matched = 0
const total = jobs.length
await Promise.all(
  Array.from(
    { length: Math.max(1, Math.min(6, availableParallelism() - 2)) },
    async () => {
      while (next < jobs.length) {
        const { name, dir, main, project, text } = jobs[next++]
        const result = ours.assemble({
          main,
          readFile: (path) => {
            if (path === main) return new TextEncoder().encode(text)
            const f = ours.findFile(project, path)
            return f && (f.bytes ?? new TextEncoder().encode(f.text))
          },
        })
        const prg = join(dir, 'out', main.replace(/\.asm$/, '.prg'))
        const said = await run(
          'java',
          ['-XX:TieredStopAtLevel=1', '-jar', jar, main, '-odir', 'out'],
          {
            cwd: dir,
            maxBuffer: 1 << 26,
            timeout: 60_000,
          },
        ).then(
          () => null,
          (e) => String(e.stdout).trim().split('\n').slice(-6).join('\n'),
        )
        const ok =
          !said && result.ok && same(readFileSync(prg), result.prg ?? [])
        if (ok) matched++
        else
          console.log(
            `BAD  ${name}: ${said ?? result.diagnostics[0]?.message ?? 'programs differ'}`,
          )
      }
    },
  ),
)
console.log(
  `${matched} of ${total} assemble the same in KickAssembler and here`,
)
process.exit(bad || matched < total ? 1 : 0)
