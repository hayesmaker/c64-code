// Compare our assembler with the real KickAssembler, byte for byte.
//
//   KICKASS=/path/to/KickAss.jar npm run conformance [-- filter]
//   npm run conformance -- --update      also rewrite the fixtures' expected files
//
// Assembles the snippets in src/asm/__fixtures__, KickAssembler's own examples
// and any sibling C64 projects found next to this repo. KickAssembler works on
// copies in node_modules/.cache/conformance, and its output is cached there by
// the hash of its inputs, so only changed programs run Java again.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'vite'

const run = promisify(execFile)
const repo = join(import.meta.dirname, '..')
const siblings = join(repo, '..')
const jar = process.env.KICKASS ?? join(siblings, 'KickAssembler/KickAss.jar')
const cache = join(repo, 'node_modules/.cache/conformance')
const fixtures = join(repo, 'src/asm/__fixtures__')
const update = process.argv.includes('--update')
const filter = process.argv.slice(2).find((a) => !a.startsWith('--'))
const jobs = Math.max(1, Math.min(6, availableParallelism() - 2))

if (!existsSync(jar)) {
  console.error(`KickAss.jar not found at ${jar}: set KICKASS`)
  process.exit(2)
}

/**
 * root: the folder copied for KickAssembler to work in; main: inside it.
 * folders: copy just these; defines, libDirs, vars: options, as in types.ts.
 */
const cases = readdirSync(fixtures)
  .filter((f) => f.endsWith('.asm') && !f.startsWith('_'))
  .map((f) => ({
    name: `fixture/${f}`,
    root: fixtures,
    main: f,
    fixture: true,
  }))
const add = (name, root, main, options = {}) => {
  if (existsSync(join(root, main))) cases.push({ name, root, main, ...options })
}
const examples = join(dirname(jar), 'Examples')
if (existsSync(examples))
  for (const dir of readdirSync(examples))
    for (const f of readdirSync(join(examples, dir)))
      if (f.endsWith('.asm')) add(`example/${f}`, join(examples, dir), f)
add('fixture/disk', join(fixtures, 'disk'), 'disk.asm')
add('thrust', join(siblings, 'thrust-c64/src'), 'thrust.asm')
add('tilt', join(siblings, 'tilt-c64/src'), 'tilt.asm')
add('c64-gta', join(siblings, 'c64-gta/src'), 'main.asm')
for (const stub of [
  'sprite-viewer',
  'charmap-viewer',
  'bitmap-viewer',
  'map-sprites',
])
  add(`c64-pad/${stub}`, join(siblings, 'c64-pad/stubs'), `${stub}.asm`)

// Rainbow Islands: every program of both packages, with its build.sh's options.
// The room and the map use files that build.sh makes, so they need one run of it.
const rainbow = join(siblings, 'rainbow-islands-c64')
for (const name of ['original', 'mod']) {
  const at = `packages/${name}`
  const program = (file, tag = '', options = {}) =>
    add(`rainbow-${name}/${file}${tag}`, rainbow, `${at}/src/${file}.asm`, {
      folders: [at, 'tools/kabutocrunch/src'],
      ...options,
    })
  for (const island of 'ABCDEFG')
    for (const part of 'JK') program(`islands/${island}${part}`)
  for (const file of ['game', 'ending', 'crack/D', 'crack/at']) program(file)
  if (name === 'original') continue
  program('game', ' test', { defines: ['LEVEL_SELECT'] })
  program('game', ' score', {
    defines: ['SCORE_ZEROS'],
    vars: { SCORE_X: '30', SCORE_Y: '60' },
  })
  const room = `${at}/build/prg/room`
  if (existsSync(join(rainbow, room)))
    program('room/SR', '', { libDirs: [room] })
  const map = `${at}/build/prg/map`
  if (existsSync(join(rainbow, map)))
    for (const defines of [[], ['MAP_TEST']])
      program('map/ZM', defines.map((d) => ` ${d}`).join(''), {
        defines,
        libDirs: [map, 'tools'],
      })
}

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => !['node_modules', '.git'].includes(e.name))
    .flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
    )

await build({
  root: repo,
  configFile: false,
  logLevel: 'error',
  publicDir: false,
  resolve: { alias: { '@': join(repo, 'src') } },
  build: {
    lib: { entry: 'scripts/asm-entry.ts', formats: ['es'], fileName: 'asm' },
    outDir: join(cache, 'bundle'),
    emptyOutDir: false,
    minify: false,
  },
})
const {
  TARGETS,
  assemble,
  buildProject,
  buildScript,
  createProject,
  setTarget,
} = await import(pathToFileURL(join(cache, 'bundle/asm.js')).href)

/**
 * Build lists: done by KickAssembler with the build.sh that Export writes.
 * Rainbow Islands' are skipped where they aren't there: they're not in the repo.
 */
const lists = [
  {
    name: 'list/cartridge',
    root: join(fixtures, 'cartridge'),
    folders: ['.'],
    main: 'game.build',
    needs: '.',
  },
  ...[
    ['original', 'original'],
    ['mod', 'mod'],
    ['ocean', 'mod'],
  ].map(([name, from]) => ({
    name: `list/rainbow-${name}`,
    root: rainbow,
    folders: [`packages/${from}`, 'orig/files', 'tools/kabutocrunch/src'],
    extra: join(repo, 'local/rainbow-islands'),
    main: `${name}.build`,
    // Made by build.sh
    needs: `packages/${from}/build`,
  })),
  // A new project, made into everything there is
  ...TARGETS.filter((t) => t.id !== 'prg').map((t) => {
    const { project } = setTarget(createProject({ name: 'Game' }), t.id)
    return { name: `target/${t.id}`, project }
  }),
]

/** Files the fixtures share: anything that isn't a test or its result. */
const helpers = () =>
  readdirSync(fixtures)
    .filter((f) => f.startsWith('_') || f.endsWith('.bin'))
    .map((f) => join(fixtures, f))

/** What KickAssembler makes of a program: files by name, or its complaint. */
async function reference({ root, main, fixture, folders, ...options }) {
  const { defines = [], libDirs = [], vars = {} } = options
  const flags = [
    ...defines.flatMap((d) => ['-define', d]),
    ...libDirs.flatMap((d) => ['-libdir', d]),
    ...Object.entries(vars).map(([k, v]) => `:${k}=${v}`),
  ]
  const hash = createHash('sha256').update(readFileSync(jar)).update(main)
  if (flags.length) hash.update(flags.join('\n'))
  const inputs = fixture
    ? [join(root, main), ...helpers()]
    : (folders ?? ['.']).flatMap((f) =>
        existsSync(join(root, f)) ? walk(join(root, f)) : [],
      )
  for (const f of inputs) hash.update(relative(root, f)).update(readFileSync(f))
  const work = join(cache, 'work', hash.digest('hex').slice(0, 24))
  const saved = join(work, 'reference.json')
  if (existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8'))

  const src = join(work, 'src')
  const out = join(work, 'out')
  mkdirSync(out, { recursive: true })
  for (const f of inputs) cpSync(f, join(src, relative(root, f)))
  const args = ['-XX:TieredStopAtLevel=1', '-XX:+UseSerialGC', '-jar', jar]
  const { stdout, failed } = await run(
    'java',
    [...args, main, '-odir', out, ...flags],
    { cwd: src, maxBuffer: 1 << 26, timeout: 60_000 },
  ).catch((e) => ({ stdout: String(e.stdout), failed: true }))
  const files = {}
  for (const f of walk(out))
    if (!/\.(sym|dbg|vs|txt)$/.test(f))
      files[relative(out, f)] = readFileSync(f).toString('base64')
  const error = /^\s*(?:Error: |.*\) Error: )(.*)$/m.exec(stdout)?.[1]
  const result = { files, error: error ?? (failed ? 'failed' : null) }
  writeFileSync(saved, JSON.stringify(result))
  return result
}

function ours({ root, main, defines, libDirs, vars }) {
  const started = performance.now()
  const result = assemble({
    main,
    defines,
    libDirs,
    vars,
    readFile: (path) => {
      const full = join(root, path)
      return existsSync(full) && statSync(full).isFile()
        ? new Uint8Array(readFileSync(full))
        : undefined
    },
  })
  const files = Object.fromEntries(result.files.map((f) => [f.name, f.bytes]))
  if (result.prg) files[basename(main).replace(/\.asm$/, '.prg')] ??= result.prg
  return { ...result, files, ms: performance.now() - started }
}

function difference(a, b) {
  if (a.equals(b)) return null
  let at = 0
  while (at < a.length && at < b.length && a[at] === b[at]) at++
  const show = (x) => x.subarray(at, at + 8).toString('hex') || 'the end'
  const address = (a[0] | (a[1] << 8)) + at - 2
  return (
    `differs at offset ${at} ($${address.toString(16)}): ` +
    `KickAss ${show(a)}, ours ${show(b)} (sizes ${a.length}, ${b.length})`
  )
}

/** Programs that use something we don't support yet, by name. */
const gaps = {
  'example/Message.asm': 'LoadPicture',
  'example/FloydSteinberg.asm': 'LoadPicture',
}

const chosen = cases.filter((c) => !filter || c.name.includes(filter))
const references = new Array(chosen.length)
let next = 0
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < chosen.length) {
      const i = next++
      references[i] = await reference(chosen[i])
    }
  }),
)

let bad = 0
let known = 0
chosen.forEach((c, i) => {
  const want = references[i]
  let problems = []
  let got
  try {
    got = ours(c)
  } catch (e) {
    problems = [`crashed: ${e.stack}`]
  }
  if (got) {
    const first = got.diagnostics.find((d) => d.severity === 'error')
    const said =
      first && `${first.file}:${first.line}:${first.col} ${first.message}`
    if (want.error && got.ok)
      problems.push(`KickAss fails (${want.error}), ours doesn't`)
    if (!want.error && !got.ok) problems.push(`ours fails: ${said}`)
    if (!want.error && got.ok)
      for (const [file, data] of Object.entries(want.files)) {
        const mine = got.files[file]
        // KickAssembler writes a bare load address when there's no code at all
        if (!mine && Buffer.from(data, 'base64').length <= 2) continue
        const d = mine
          ? difference(Buffer.from(data, 'base64'), Buffer.from(mine))
          : 'missing from ours'
        if (d) problems.push(`${file} ${d}`)
      }
  }
  const gap = gaps[c.name]
  if (problems.length === 1 && gap && problems[0].includes(gap)) {
    known++
    console.log(`gap  ${c.name} needs ${gap}`)
    return
  }
  if (problems.length) bad++
  const time = got ? `${got.ms.toFixed(0)} ms, ${got.passes} passes` : ''
  const both = want.error && !problems.length ? '(an error in both) ' : ''
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${c.name} ${both}${time}`)
  for (const p of problems) console.log(`       ${p}`)
  if (update && c.fixture)
    writeFileSync(
      join(fixtures, c.main.replace(/\.asm$/, '.json')),
      `${JSON.stringify(want.error ? { error: true } : { files: want.files }, null, 2)}\n`,
    )
})
/** Text files as text, which is where the build list is looked for. */
const asSource = ({ path, bytes }) =>
  /\.(build|sh)$/.test(path)
    ? { path, text: new TextDecoder().decode(bytes) }
    : { path, bytes }

function listFiles({ root, folders, extra }) {
  const paths = folders
    .flatMap((f) => walk(join(root, f)).map((p) => relative(root, p)))
    .filter((p) => !p.endsWith('.crt'))
  return [
    ...paths.map((path) => ({ path, bytes: readFileSync(join(root, path)) })),
    ...(extra ? walk(extra) : []).map((p) => ({
      path: relative(extra, p),
      bytes: readFileSync(p),
    })),
  ]
}

async function checkList({ project, ...list }) {
  const main = project?.main ?? list.main
  const files = project
    ? project.files.map(({ path, text }) => ({
        path,
        bytes: Buffer.from(text),
      }))
    : listFiles(list)
  const got = buildProject({ main, files })
  if (!got.program) {
    const d = got.diagnostics.at(0)
    return { got, problem: `ours fails: ${d?.file}:${d?.line} ${d?.message}` }
  }
  const script = buildScript({ main, files: files.map(asSource) })
  const hash = createHash('sha256').update(readFileSync(jar))
  for (const f of [...files, { path: '', bytes: script.text }])
    hash.update(f.path).update(f.bytes)
  const work = join(cache, 'work', `list-${hash.digest('hex').slice(0, 24)}`)
  const saved = join(work, 'result.bin')
  if (!existsSync(saved)) {
    const src = join(work, 'src')
    for (const f of files) {
      mkdirSync(dirname(join(src, f.path)), { recursive: true })
      writeFileSync(join(src, f.path), f.bytes)
    }
    writeFileSync(join(src, script.path), script.text)
    await run('sh', [script.path], {
      cwd: src,
      env: {
        ...process.env,
        KICKASS: jar,
        JAVA_TOOL_OPTIONS: '-XX:TieredStopAtLevel=1 -XX:+UseSerialGC',
      },
      maxBuffer: 1 << 26,
      timeout: 300_000,
    })
    const last = /^ *assemble \S+ "\$top"(?:\/(\S*))?/gm
    const folder = [...script.text.matchAll(last)].at(-1)[1] ?? ''
    writeFileSync(saved, readFileSync(join(src, folder, got.program.name)))
  }
  return {
    got,
    problem: difference(readFileSync(saved), Buffer.from(got.program.bytes)),
  }
}

const chosenLists = lists.filter(
  (l) =>
    (!filter || l.name.includes(filter)) &&
    (!l.extra || existsSync(l.extra)) &&
    (l.project || existsSync(join(l.root, l.needs))),
)
const checked = await Promise.all(
  chosenLists.map((l) =>
    checkList(l).catch((e) => ({ problem: `KickAss fails: ${e.stdout ?? e}` })),
  ),
)
checked.forEach(({ got, problem }, i) => {
  if (problem) bad++
  const time = got ? `${got.ms.toFixed(0)} ms` : ''
  console.log(`${problem ? 'FAIL' : 'ok  '} ${chosenLists[i].name} ${time}`)
  if (problem) console.log(`       ${problem}`)
})
const total = chosen.length + chosenLists.length
console.log(
  `${total - bad - known} of ${total} match KickAssembler, ${known} known gaps, ${bad} wrong`,
)
process.exit(bad ? 1 : 0)
