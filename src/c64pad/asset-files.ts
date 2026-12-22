import type { ProjectFile } from '@/project/project'
import type { PadAsset, PadCharset, PadMap, PadSpriteSet } from './pad-file'

/**
 * The files an asset becomes: its data as .bin files, and a .asm that imports
 * them with labels for everything. Bytes, labels and file names are those of
 * C64-Pad's own KickAssembler exports, so code can move between the two.
 */
export interface AssetFiles {
  /** The .asm to import comes first. */
  files: [asm: ProjectFile, ...data: Array<ProjectFile>]
  /** Every name the .asm defines. */
  names: Array<string>
}

export interface Where {
  /** Folder in the project the files go in. */
  folder: string
  /** The same folder as the main file would import from it. */
  from: string
  /** C64-Pad project name. */
  project: string
}

/** A KickAssembler name from one somebody typed, as C64-Pad makes them. */
export function asmLabel(name: string, fallback: string): string {
  const label = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return !label ? fallback : /^[0-9]/.test(label) ? `_${label}` : label
}

export function assetFiles(
  asset: PadAsset,
  label: string,
  where: Where,
): AssetFiles {
  const out = new Writer(label, where)
  if (asset.kind === 'sprites') writeSprites(out, asset)
  else if (asset.kind === 'charset') writeCharset(out, asset)
  else writeMap(out, asset)
  return out.finish()
}

const COLOUR_NAMES = [
  'black',
  'white',
  'red',
  'cyan',
  'purple',
  'green',
  'blue',
  'yellow',
  'orange',
  'brown',
  'light red',
  'dark grey',
  'grey',
  'light green',
  'light blue',
  'light grey',
]

class Writer {
  private readonly lines: Array<string> = []
  private readonly data: Array<ProjectFile> = []
  private readonly names = new Set<string>()

  constructor(
    readonly prefix: string,
    private readonly where: Where,
  ) {}

  /** What it is and how to get it into a program, at the top of the file. */
  title(what: string, address: string) {
    this.lines.push(
      `// ${what}, from the C64-Pad project "${this.where.project}"`,
      '// To change it, use C64-Pad and add the project here again: that replaces',
      '// this file, so keep your own code in another one.',
      '//',
      `//     * = ${address}`,
      `//     #import "${this.where.from}${this.prefix}.asm"`,
    )
  }

  text(...lines: Array<string>) {
    this.lines.push(...lines)
  }

  label(name: string, value: string | number, about: string) {
    const full = `${this.prefix}_${name}`
    this.names.add(full)
    this.lines.push(`.label ${full} = ${value}  // ${about}`)
  }

  colour(name: string, value: number, about: string) {
    this.label(name, value, `${COLOUR_NAMES[value]}: ${about}`)
  }

  /** A label with a .bin file's bytes at it. */
  bytes(name: string, file: string, bytes: Uint8Array) {
    const full = name ? `${this.prefix}_${name}` : this.prefix
    this.names.add(full)
    this.data.push({
      path: `${this.where.folder}${this.prefix}${file}`,
      bytes,
    })
    this.lines.push(
      `${full}:`,
      `    .import binary "${this.prefix}${file}"  // ${bytes.length} bytes`,
    )
  }

  has(name: string): boolean {
    return this.names.has(`${this.prefix}_${name}`)
  }

  finish(): AssetFiles {
    return {
      files: [
        {
          path: `${this.where.folder}${this.prefix}.asm`,
          text: `${this.lines.join('\n')}\n`,
        },
        ...this.data,
      ],
      names: [...this.names],
    }
  }
}

// --- Sprites

const STRIDE = 64

function writeSprites(out: Writer, set: PadSpriteSet) {
  const { prefix } = out
  out.title(`Sprites "${set.name}"`, '$2000')
  out.text(
    '//',
    '// A sprite pointer is its address / 64 in the VIC bank:',
    `//     lda #(${prefix}_0 & $3fff) / 64`,
    '//     sta $07f8',
    '',
  )
  out.label('count', set.sprites.length, 'sprites')
  out.colour('mc1', set.multicolour1, '$d025')
  out.colour('mc2', set.multicolour2, '$d026')
  set.sprites.forEach((s, i) => out.colour(`${i}_color`, s.colour, '$d027+n'))

  set.animations.forEach((a, i) => {
    if (!a.frames.length) return
    const base = asmLabel(a.name, `animation_${i}`).replace(/^_/, '')
    let name = base
    for (let n = 2; out.has(`${name}_frames`); n++) name = `${base}_${n}`
    out.text(
      '',
      `// Animation "${a.name}"${a.pingpong ? ', plays forwards then backwards' : ''}`,
    )
    out.label(`${name}_frames`, a.frames.length, 'steps')
    out.label(`${name}_speed`, a.speed, 'screen frames per step')
    if (a.frames.every((f, k) => f === a.frames[0] + k))
      out.label(`${name}_first`, a.frames[0], 'its sprites follow each other')
    else
      a.frames.forEach((f, k) =>
        out.label(`${name}_frame_${k}`, f, `sprite of step ${k}`),
      )
  })

  const data = new Uint8Array(set.sprites.length * STRIDE)
  set.sprites.forEach((s, i) => data.set(s.data, i * STRIDE))
  out.text('', `.align ${STRIDE}`)
  out.bytes('', '.bin', data)
  set.sprites.forEach((s, i) => {
    const about = [
      s.name,
      s.multicolour ? 'multicolour' : 'hires',
      ...(s.expandX ? ['expand X'] : []),
      ...(s.expandY ? ['expand Y'] : []),
    ]
    out.label(String(i), `${prefix} + ${i * STRIDE}`, about.join(', '))
  })
}

// --- Charsets

const MODE_NAMES = {
  hires: 'hires',
  multicolor: 'multicolour',
  ecm: 'extended background colour',
  bitmap: 'multicolour bitmap',
}

/** Whether tile numbers need two bytes. */
const isWide = (cs: PadCharset) => cs.colours.length > 256

const hasAttributes = (cs: PadCharset) =>
  cs.attributes.subarray(0, cs.mode === 'ecm' ? 64 : undefined).some(Boolean) ||
  cs.attributeNames.some(Boolean)

/** One value per screen code. In ECM the top two bits pick the background. */
const perCode = (cs: PadCharset, values: Uint8Array) =>
  values.map((_, code) => values[cs.mode === 'ecm' ? code & 63 : code] & 15)

function writeCharset(out: Writer, cs: PadCharset) {
  const { prefix } = out
  const bitmap = cs.mode === 'bitmap'
  const each = bitmap ? 'tile' : 'screen code'
  const [ecm1, ecm2, ecm3] = cs.ecmBackgrounds
  out.title(`Charset "${cs.name}", ${MODE_NAMES[cs.mode]}`, '$2000')
  out.text(
    '//',
    ...(bitmap
      ? [
          '// Tiles for a bitmap: your code copies the 8 bytes of each tile into it.',
          `// Tile n is at ${prefix}_chars + n * 8. Its colours: 01 and 10 in screen RAM,`,
          '// 11 in colour RAM.',
        ]
      : [
          '// Show it, with the screen at $0400:',
          `//     lda #$10 | ((${prefix}_chars & $3fff) / $800) << 1`,
          '//     sta $d018',
          ...(cs.mode === 'multicolor'
            ? ['//     lda #$18', '//     sta $d016  // multicolour on']
            : cs.mode === 'ecm'
              ? ['//     lda #$5b', '//     sta $d011  // extended colour on']
              : []),
        ]),
    '',
  )
  out.colour('d021', cs.background, 'background')
  if (cs.mode === 'multicolor') {
    out.colour('d022', cs.multicolour1, 'multicolour 1')
    out.colour('d023', cs.multicolour2, 'multicolour 2')
  }
  if (cs.mode === 'ecm') {
    out.colour('d022', ecm1, 'background 1')
    out.colour('d023', ecm2, 'background 2')
    out.colour('d024', ecm3, 'background 3')
  }

  const named = cs.attributeNames.flatMap((name, value) =>
    name && value ? [{ name, value }] : [],
  )
  if (named.length) {
    out.text('', '// Attributes')
    for (const { name, value } of named) {
      let label = `attr_${asmLabel(name, String(value)).replace(/^_/, '')}`
      if (out.has(label)) label = `${label}_${value}`
      out.label(label, value, name)
    }
  }

  if (!bitmap)
    out.text('', '// The VIC needs it on a $800 boundary', '.align $800')
  else out.text('')
  out.bytes(
    'chars',
    '-chars.bin',
    cs.mode === 'ecm' ? cs.data.slice(0, 64 * 8) : cs.data,
  )
  out.text('', `// Colour RAM value of each ${each}`)
  out.bytes('colours', '-colours.bin', perCode(cs, cs.colours))
  if (bitmap) {
    out.text('', '// Screen RAM value of each tile')
    out.bytes('screen', '-screen.bin', cs.screenColours)
  }
  if (hasAttributes(cs)) {
    out.text('', `// Attribute of each ${each}, 0 for none`)
    out.bytes('attributes', '-attributes.bin', perCode(cs, cs.attributes))
  }
}

// --- Maps

function writeMap(out: Writer, map: PadMap) {
  const { prefix } = out
  const cs = map.charset
  const bitmap = cs.mode === 'bitmap'
  const wide = isWide(cs)
  const codes = `${prefix}_${wide ? 'lo' : 'data'}`
  out.title(
    `Map "${map.name}", ${map.width} x ${map.height}, drawn with charset "${cs.name}"`,
    '$4000',
  )
  out.text(
    '//',
    '// One byte per cell, row by row: the cell at column, row is at',
    `//     ${codes} + row * ${prefix}_width + column`,
  )
  if (map.width === 40 && map.height === 25)
    out.text(
      '//',
      '// Copy it to the screen at $0400:',
      '//     ldx #0',
      '// !:  .for (var i = 0; i < 1000; i += 250) {',
      `//         lda ${bitmap ? `${prefix}_screen` : codes} + i,x`,
      '//         sta $0400 + i,x',
      `//         lda ${prefix}_colours + i,x`,
      '//         sta $d800 + i,x',
      '//     }',
      '//     inx',
      '//     cpx #250',
      '//     bne !-',
    )
  out.text('')
  out.label('width', map.width, 'cells across')
  out.label('height', map.height, 'cells down')

  const low = Uint8Array.from(map.cells, (c) => c & 255)
  if (wide) {
    out.text('', '// Tile numbers are lo + hi * 256')
    out.bytes('lo', '-map-lo.bin', low)
    out.bytes(
      'hi',
      '-map-hi.bin',
      Uint8Array.from(map.cells, (c) => c >> 8),
    )
  } else {
    out.text('', `// ${bitmap ? 'Tile number' : 'Screen code'} of each cell`)
    out.bytes('data', '-map.bin', low)
  }
  const { colours, screen } = cellColours(map)
  out.text('', '// Colour RAM of each cell')
  out.bytes('colours', '-colours.bin', colours)
  if (bitmap) {
    out.text('', '// Screen RAM of each cell')
    out.bytes('screen', '-screen.bin', screen)
  }
  if (hasAttributes(cs)) {
    const table = perCode(cs, cs.attributes)
    out.text('', '// Attribute of each cell, 0 for none')
    out.bytes(
      'attributes',
      '-attributes.bin',
      Uint8Array.from(map.cells, (c) => table[c]),
    )
  }
}

/** Colour and screen RAM per cell. Bitmap cells can have their own colours. */
function cellColours({ cells, charset, cellColours: own }: PadMap) {
  const table = perCode(charset, charset.colours)
  const colours = Uint8Array.from(cells, (c) => table[c])
  const screen = Uint8Array.from(cells, (c) => charset.screenColours[c])
  if (own && charset.mode === 'bitmap')
    cells.forEach((_, i) => {
      const [c01, c10, c11] = own.subarray(i * 3, i * 3 + 3)
      if (c01 !== 255) screen[i] = (c01 << 4) | (screen[i] & 15)
      if (c10 !== 255) screen[i] = (screen[i] & 0xf0) | c10
      if (c11 !== 255) colours[i] = c11
    })
  return { colours, screen }
}
