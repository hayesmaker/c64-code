import { crc32 } from '@/platform/zip'
import {
  baseName,
  findFile,
  createProject,
  isText,
  setText,
} from '@/project/project'
import { bestView, isEmpty } from './drawn'
import { planImport, readManifests, rememberMain } from './import-pad'
import { readAssets } from './project-assets'
import type { PadFolder } from './project-assets'
import type { Project } from '@/project/project'
import type { PlannedAsset } from './import-pad'
import type { PadCharset, PadMap, PadProject, PadSpriteSet } from './pad-file'

/** The I/O chips begin here, so nothing can go further. */
const TOP = 0xd000
const BASIC_ROM = 0xa000

interface Planned<T> {
  planned: PlannedAsset
  label: string
  asset: T
}

/** What the first program shows. */
interface Scene {
  charset?: Planned<PadCharset>
  map?: Planned<PadMap>
  sprites?: Planned<PadSpriteSet>
}

const isBitmap = (s: Scene) => s.charset?.asset.mode === 'bitmap'

/** An empty project to choose a C64-Pad project's assets for. */
export function blankProject(pad: PadProject): Project {
  return createProject({
    name: pad.name,
    files: [{ path: 'main.asm', text: '' }],
  })
}

/**
 * Give a project that has just got its first assets a program that shows them:
 * the map with this id, if there is one and it fits.
 */
export function withStarter(
  project: Project,
  pad: PadProject,
  show?: string,
): Project {
  const plan = planImport(project, pad)
  const here = plan.assets.filter((a) => a.state === 'same')
  return putStarter(
    project,
    { name: pad.name, folder: plan.folder, assets: here },
    show,
  )
}

function putStarter(project: Project, pad: PadFolder, show?: string): Project {
  const { main } = project
  const text = starter(pad.name, fromMain(project, pad), pad.assets, show)
  return rememberMain(setText(project, main, text), pad.folder, {
    path: main,
    crc: checksum(text),
  })
}

/** The folder as the main file would import from it. */
function fromMain({ main }: Project, { folder }: PadFolder): string {
  const here = main.slice(0, -baseName(main).length)
  return folder.startsWith(here) ? folder.slice(here.length) : folder
}

/** Whichever part of the map it shows. */
const checksum = (text: string) =>
  crc32(
    new TextEncoder().encode(
      text.replace(/^(\.const (?:LEFT|TOP) = )\d+/gm, '$1'),
    ),
  )

/** Whether the main file is a program made here, that nobody has changed. */
export function isStarter(project: Project): boolean {
  const main = findFile(project, project.main)
  return (
    !!main &&
    isText(main) &&
    readManifests(project).some(
      (m) => m.main?.path === main.path && m.main.crc === checksum(main.text),
    )
  )
}

/** The C64-Pad asset a file is, with the others it came with. */
function assetAt(project: Project, path: string) {
  for (const pad of readAssets(project)) {
    const found = pad.assets.find((a) => a.files[0].path === path)
    if (!found) continue
    const { asset } = found
    if (asset.kind !== 'charset' || asset.mode !== 'bitmap')
      return { pad, found }
    // Tiles are only something to look at in a map.
    const map = pad.assets.find(
      ({ asset: a }) =>
        a.kind === 'map' && a.charset.id === asset.id && !isEmpty(a),
    )
    if (map) return { pad, found: map }
    throw new Error(`No map uses the tiles of “${asset.name}” yet`)
  }
  throw new Error('This isn’t a C64-Pad asset that can be shown')
}

/** Put a program in the main file that shows this asset, and more if it fits. */
export function showInMain(project: Project, path: string): Project {
  const { pad, found } = assetAt(project, path)
  mustFit(pad, found)
  return putStarter(project, pad, found.asset.id)
}

/** A program that shows one asset, beside the project's own. */
export function viewer(
  project: Project,
  path: string,
): { main: string; files: Project['files']; shows: string } {
  const { pad, found } = assetAt(project, path)
  const assets = mustFit(pad, found)
  const here = project.main.slice(0, -baseName(project.main).length)
  let main = `${here}c64pad-view.asm`
  while (findFile(project, main)) main = main.replace(/\.asm$/, '-.asm')
  const text = starter(pad.name, fromMain(project, pad), assets, found.asset.id)
  const kinds = { map: 'map', charset: 'charset', sprites: 'sprites' }
  return {
    main,
    files: [...project.files, { path: main, text }],
    shows: `the ${kinds[found.asset.kind]} “${found.asset.name}”${isEmpty(found.asset) ? ', which is empty' : ''}`,
  }
}

/** What it takes to show an asset; an error if that can't be done. */
function mustFit(pad: PadFolder, found: PlannedAsset): Array<PlannedAsset> {
  const { asset } = found
  const assets = pad.assets.filter(
    (a) =>
      a === found || (asset.kind === 'map' && a.asset.id === asset.charset.id),
  )
  const scene = choose(assets, asset.id)
  if (
    ![scene.map, scene.charset, scene.sprites].some((s) => s?.asset === asset)
  )
    throw new Error(
      asset.kind === 'sprites'
        ? `The first 8 sprites of “${asset.name}” are empty`
        : `“${asset.name}” is too big to show by itself in the C64’s memory`,
    )
  return assets
}

function starter(
  project: string,
  folder: string,
  assets: Array<PlannedAsset>,
  show: string | undefined,
): string {
  const scene = choose(assets, show)
  // In a bitmap's VIC bank: the bitmap itself, the screen, then these.
  const from = isBitmap(scene) ? 0x6400 : 0x2000
  // Names in here are local, or can't be an asset's: but for this one.
  const start = assets.some((a) => a.label === 'start') ? 'begin' : 'start'
  const shown = order(scene)
  const imports = [...shown]
  let end = shown.reduce(after, from)
  const left: Array<PlannedAsset> = []
  // What's empty can best be missed.
  const drawnFirst = [...assets].sort(
    (a, b) => Number(isEmpty(a.asset)) - Number(isEmpty(b.asset)),
  )
  for (const a of drawnFirst) {
    if (shown.includes(a)) continue
    const next = after(end, a)
    if (next <= TOP) {
      imports.push(a)
      end = next
    } else left.push(a)
  }
  const view = scene.map ? bestView(scene.map.asset) : { left: 0, top: 0 }
  const file = (a: PlannedAsset) => `#import "${folder}${a.label}.asm"`
  const code = [
    `// "${project}", from C64-Pad: press Run (Ctrl+Enter) to see it on the C64.`,
    ...describe(scene),
    '',
    `BasicUpstart2(${start})`,
    '',
    ...(isBitmap(scene)
      ? [
          '.const BITMAP = $4000',
          '.const SCREEN = $6000                  // both in the same 16K for the VIC',
        ]
      : ['.const SCREEN = $0400']),
    ...(scene.map
      ? [
          // Numbers, as KickAssembler has to know them before it gets to the map.
          `.const COLUMNS = ${Math.min(40, scene.map.asset.width)}                    // as much of the map as fits`,
          `.const ROWS = ${Math.min(25, scene.map.asset.height)}`,
          `.const LEFT = ${view.left}                        // the part to show: try others`,
          `.const TOP = ${view.top}`,
        ]
      : []),
    '',
    '* = $0810 "Code"',
    '',
    `${start}: {`,
    ...setUp(scene, end),
    ...drawing(scene),
    ...spriteCode(scene),
    '    jmp *                   // your game goes here',
    '}',
    ...(isBitmap(scene) && scene.map ? drawTiles(scene) : []),
    '',
    '// ---------------------------------------------------------------- assets',
    '',
    `* = $${from.toString(16)} "Assets"`,
    '',
    ...imports.map(file),
    ...(left.length
      ? [
          '',
          "// There's no room for these as well:",
          ...left.map((a) => `// ${file(a)}`),
        ]
      : []),
  ]
  return `${code.join('\n')}\n`
}

const order = ({ charset, map, sprites }: Scene): Array<PlannedAsset> =>
  (charset?.asset.mode === 'bitmap'
    ? [sprites, charset, map]
    : [charset, sprites, map]
  ).flatMap((a) => (a ? [a.planned] : []))

/** Where memory is free after an asset that begins at an address or beyond. */
function after(address: number, { asset, files }: PlannedAsset): number {
  const align =
    asset.kind === 'sprites'
      ? 64
      : asset.kind === 'charset' && asset.mode !== 'bitmap'
        ? 0x800
        : 1
  const size = files.reduce((n, f) => n + (isText(f) ? 0 : f.bytes.length), 0)
  return Math.ceil(address / align) * align + size
}

/** The first map with its charset, or a charset, and sprites: if they fit. */
function choose(assets: Array<PlannedAsset>, show?: string): Scene {
  const as = <T>(planned: PlannedAsset, asset: T): Planned<T> => ({
    planned,
    label: planned.label,
    asset,
  })
  const maps: Array<Planned<PadMap>> = []
  const charsets: Array<Planned<PadCharset>> = []
  const sets: Array<Planned<PadSpriteSet>> = []
  for (const a of assets) {
    if (a.asset.kind === 'map') maps.push(as(a, a.asset))
    else if (a.asset.kind === 'charset') charsets.push(as(a, a.asset))
    else if (a.asset.sprites.slice(0, 8).some((s) => s.data.some(Boolean)))
      sets.push(as(a, a.asset))
  }
  const rank = ({ asset }: Planned<PadMap | PadCharset | PadSpriteSet>) =>
    asset.id === show ? 0 : isEmpty(asset) ? 2 : 1
  maps.sort((a, b) => rank(a) - rank(b))
  charsets.sort((a, b) => rank(a) - rank(b))
  sets.sort((a, b) => rank(a) - rank(b))
  const scenes: Array<Scene> = [
    // A charset that was asked for goes before every map.
    ...charsets
      .filter((c) => c.asset.id === show && c.asset.mode !== 'bitmap')
      .map((charset) => ({ charset })),
    ...maps.flatMap((map) => {
      const charset = charsets.find((c) => c.asset.id === map.asset.charset.id)
      return charset ? [{ map, charset }] : []
    }),
    ...charsets
      // Tiles of a bitmap are nothing to look at without a map.
      .filter((c) => c.asset.mode !== 'bitmap')
      .map((charset) => ({ charset })),
    {},
  ]
  const fits = (s: Scene) =>
    order(s).reduce(after, isBitmap(s) ? 0x6400 : 0x2000) <= TOP
  for (const scene of scenes) {
    if (!fits(scene)) continue
    const sprites = sets.find((x) => fits({ ...scene, sprites: x }))
    return { ...scene, ...(sprites && { sprites }) }
  }
  return {}
}

function describe({ charset, map, sprites }: Scene): Array<string> {
  const what = [
    ...(map
      ? [`the map "${map.asset.name}"`]
      : charset
        ? [`the charset "${charset.asset.name}"`]
        : []),
    ...(sprites ? [`sprites of "${sprites.asset.name}"`] : []),
  ]
  return what.length
    ? [`// It shows ${what.join(', and ')}.`]
    : ['// It imports what you chose, and shows nothing yet.']
}

function setUp(scene: Scene, end: number): Array<string> {
  const { charset } = scene
  const background = charset ? `${charset.label}_d021` : 'BLACK'
  const lines = [
    `    lda #${background}`,
    '    sta $d020               // border',
    '    sta $d021               // background',
    '    sta $0286               // clear the screen in that colour too',
    '    jsr $e544',
    '    sei                     // no interrupts: nothing here needs them',
  ]
  if (end > BASIC_ROM)
    lines.push(
      '    lda #$36                // BASIC out of the way: there are assets under it',
      '    sta $01',
    )
  if (!charset) return lines
  const { label, asset } = charset
  if (asset.mode === 'bitmap')
    return [
      ...lines,
      '',
      '    lda $dd00               // show the VIC $4000-$7fff',
      '    and #%11111100',
      '    ora #%00000010',
      '    sta $dd00',
      '    lda #((SCREEN & $3fff) / $400) << 4 | ((BITMAP & $3fff) / $2000) << 3',
      '    sta $d018',
      '    lda #$3b                // bitmap on',
      '    sta $d011',
      '    lda #$18                // multicolour on',
      '    sta $d016',
    ]
  const extra = { hires: 0, multicolor: 2, ecm: 3 }[asset.mode]
  return [
    ...lines,
    '',
    `    lda #$10 | ((${label}_chars & $3fff) / $800) << 1`,
    '    sta $d018               // where the charset is',
    ...(asset.mode === 'multicolor'
      ? ['    lda #$18                // multicolour on', '    sta $d016']
      : asset.mode === 'ecm'
        ? ['    lda #$5b                // extended colour on', '    sta $d011']
        : []),
    ...Array.from({ length: extra }, (_, i) => [
      `    lda #${label}_d02${i + 2}`,
      `    sta $d02${i + 2}`,
    ]).flat(),
  ]
}

function drawing(scene: Scene): Array<string> {
  const { charset, map } = scene
  if (!charset) return []
  if (!map)
    return [
      '',
      '    ldx #0                  // every char, in its colour',
      '!:  txa',
      '    sta SCREEN,x',
      `    lda ${charset.label}_colours,x`,
      '    sta $d800,x',
      '    inx',
      ...(charset.asset.mode === 'ecm'
        ? [
            '    cpx #64                 // the rest are these on other backgrounds',
          ]
        : []),
      '    bne !-',
    ]
  const bitmap = charset.asset.mode === 'bitmap'
  return [
    '',
    ...(bitmap ? ['    jsr drawTiles', ''] : []),
    '    ldx #COLUMNS - 1        // copy every row at once, from right to left',
    'column:',
    '    .for (var row = 0; row < ROWS; row++) {',
    `        lda ${map.label}_${bitmap ? 'screen' : 'data'} + (TOP + row) * ${map.label}_width + LEFT,x`,
    '        sta SCREEN + row * 40,x',
    `        lda ${map.label}_colours + (TOP + row) * ${map.label}_width + LEFT,x`,
    '        sta $d800 + row * 40,x',
    '    }',
    '    dex',
    '    bmi !+                  // (the loop is too long for one branch)',
    '    jmp column',
    '!:',
  ]
}

function spriteCode({ sprites: set, map, charset }: Scene): Array<string> {
  if (!set) return []
  const { label, asset } = set
  const shown = asset.sprites.slice(0, 8)
  const bits = (on: (s: (typeof shown)[number]) => boolean) =>
    `%${shown
      .map((s) => (on(s) ? '1' : '0'))
      .reverse()
      .join('')
      .padStart(8, '0')}`
  // Room for double width ones, if they all fit then
  const step = shown.length < 7 && shown.some((s) => s.expandX) ? 52 : 36
  const far = shown.map((_, i) => 32 + i * step > 255)
  const farBits = `%${far
    .map((on) => (on ? '1' : '0'))
    .reverse()
    .join('')
    .padStart(8, '0')}`
  const registers = [
    { value: bits((s) => s.multicolour), to: '$d01c', about: 'multicolour' },
    { value: bits((s) => s.expandX), to: '$d01d', about: 'double width' },
    { value: bits((s) => s.expandY), to: '$d017', about: 'double height' },
    { value: `${label}_mc1`, to: '$d025' },
    { value: `${label}_mc2`, to: '$d026' },
  ]
  return [
    '',
    `    // ${shown.length === 1 ? 'A sprite' : `${shown.length} sprites in a row`}`,
    `    .var colours = List().add(${shown.map((_, i) => `${label}_${i}_color`).join(', ')})`,
    '    .for (var i = 0; i < colours.size(); i++) {',
    `        .var x = 32 + i * ${step}`,
    `        lda #(${label}_0 & $3fff) / 64 + i`,
    '        sta SCREEN + $3f8 + i',
    '        lda #colours.get(i)',
    '        sta $d027 + i',
    '        lda #<x',
    '        sta $d000 + i * 2',
    `        lda #${map ? 200 : charset ? 150 : 100}`,
    '        sta $d001 + i * 2',
    '    }',
    ...(far.includes(true)
      ? [
          `    lda #${farBits}          // those with x over 255`,
          '    sta $d010',
        ]
      : []),
    ...registers.flatMap(({ value, to, about }) => [
      `    lda #${value}${about ? `          // ${about}` : ''}`,
      `    sta ${to}`,
    ]),
    `    lda #${bits(() => true)}          // and show them`,
    '    sta $d015',
  ]
}

/** Copy the pixels of a bitmap's tiles, as there are no chars in a bitmap. */
function drawTiles({ map, charset }: Scene): Array<string> {
  if (!map || !charset) return []
  const wide = map.planned.files.some((f) => f.path.endsWith('-map-hi.bin'))
  const cells = `${map.label}_${wide ? 'lo' : 'data'}`
  const corner = `TOP * ${map.label}_width + LEFT`
  const point = (to: string, at: string) => [
    `    lda #<${at}`,
    `    sta ${to}`,
    `    lda #>${at}`,
    `    sta ${to} + 1`,
  ]
  const add = (to: string, what: string) => [
    '    clc',
    `    lda ${to}`,
    `    adc #<${what}`,
    `    sta ${to}`,
    `    lda ${to} + 1`,
    `    adc #>${what}`,
    `    sta ${to} + 1`,
  ]
  return [
    '',
    '// Copy the 8 bytes of each tile in the map to the bitmap.',
    'drawTiles: {',
    '    .label tile = $f7',
    '    .label target = $f9',
    '    .label cells = $fb',
    ...(wide ? ['    .label cellsHigh = $fd'] : []),
    '',
    '    lda #0                  // clear it first',
    '    tax',
    '!:  .for (var page = 0; page < 32; page++) sta BITMAP + page * $100,x',
    '    inx',
    '    bne !-',
    '',
    ...point('target', 'BITMAP'),
    ...point('cells', `(${cells} + ${corner})`),
    ...(wide ? point('cellsHigh', `(${map.label}_hi + ${corner})`) : []),
    '    ldx #ROWS',
    'row:',
    '    ldy #0',
    'column:',
    wide ? '    lda (cellsHigh),y' : '    lda #0',
    '    sta tile + 1',
    '    lda (cells),y           // tile number * 8',
    '    .for (var i = 0; i < 3; i++) {',
    '        asl',
    '        rol tile + 1',
    '    }',
    '    clc',
    `    adc #<${charset.label}_chars`,
    '    sta tile',
    '    lda tile + 1',
    `    adc #>${charset.label}_chars`,
    '    sta tile + 1',
    '    sty restore + 1',
    '    ldy #7',
    '!:  lda (tile),y',
    '    sta (target),y',
    '    dey',
    '    bpl !-',
    ...add('target', '8'),
    'restore:',
    '    ldy #0                  // (changed above)',
    '    iny',
    '    cpy #COLUMNS',
    '    bne column',
    '',
    ...add('target', '(320 - COLUMNS * 8)'),
    ...add('cells', `${map.label}_width`),
    ...(wide ? add('cellsHigh', `${map.label}_width`) : []),
    '    dex',
    '    beq !+',
    '    jmp row',
    '!:  rts',
    '}',
  ]
}
