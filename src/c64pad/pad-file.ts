import { base64ToBytes } from '@/storage/bytes'

/**
 * Reads `.c64pad` files, C64-Pad's own project format: only what a program
 * needs from them. Files from every version so far (1-5) can be read.
 */
const FORMAT = 'c64pad-project'
const NEWEST_VERSION = 5

export const isPadFile = (path: string) => /\.c64pad$/i.test(path)

export interface PadSprite {
  id: string
  name: string
  multicolour: boolean
  colour: number
  expandX: boolean
  expandY: boolean
  /** 63 bytes. */
  data: Uint8Array
}

export interface PadAnimation {
  name: string
  /** Sprites by their place in the set. */
  frames: Array<number>
  /** Screen frames per step. */
  speed: number
  pingpong: boolean
}

export interface PadSpriteSet {
  kind: 'sprites'
  id: string
  name: string
  multicolour1: number
  multicolour2: number
  sprites: Array<PadSprite>
  animations: Array<PadAnimation>
}

export type CharsetMode = 'hires' | 'multicolor' | 'ecm' | 'bitmap'

export interface PadCharset {
  kind: 'charset'
  id: string
  name: string
  mode: CharsetMode
  /** 8 bytes per char; the lists after it have one entry per char. */
  data: Uint8Array
  colours: Uint8Array
  screenColours: Uint8Array
  attributes: Uint8Array
  /** Names of attributes 0-15, '' when there is none. */
  attributeNames: Array<string>
  background: number
  multicolour1: number
  multicolour2: number
  ecmBackgrounds: Array<number>
}

export interface PadMap {
  kind: 'map'
  id: string
  name: string
  charset: PadCharset
  width: number
  height: number
  /** Screen codes, row by row. */
  cells: Uint16Array
  /** Colours set on cells: 3 each, 255 where the char's own shows. */
  cellColours: Uint8Array | null
}

export type PadAsset = PadSpriteSet | PadCharset | PadMap

export interface PadProject {
  id: string
  name: string
  /** Sprite sets, then charsets, then maps. */
  assets: Array<PadAsset>
}

export class PadFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PadFileError'
  }
}

type Raw = Record<string, unknown>

const isRaw = (v: unknown): v is Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const damaged = (what: string) =>
  new PadFileError(`This C64-Pad file is damaged (${what})`)

/** Arrays of numbers are stored as { $bytes } or { $words }, in base64. */
function revive(_key: string, value: unknown): unknown {
  if (!isRaw(value) || Object.keys(value).length !== 1) return value
  if (typeof value.$bytes === 'string') return base64ToBytes(value.$bytes)
  if (typeof value.$words === 'string') {
    const raw = base64ToBytes(value.$words)
    return Uint16Array.from(
      { length: raw.length >> 1 },
      (_, i) => raw[i * 2] | (raw[i * 2 + 1] << 8),
    )
  }
  return value
}

export function readPadFile(contents: Uint8Array): PadProject {
  let file: unknown
  try {
    file = JSON.parse(new TextDecoder().decode(contents), revive)
  } catch {
    throw new PadFileError('This is not a C64-Pad project file')
  }
  if (!isRaw(file) || file.format !== FORMAT || !isRaw(file.project))
    throw new PadFileError('This is not a C64-Pad project file')
  const p = file.project
  if (typeof p.version !== 'number') throw damaged('it has no version')
  if (p.version > NEWEST_VERSION)
    throw new PadFileError(
      'This was saved by a newer C64-Pad than C64-Code knows: please update C64-Code',
    )
  const charsets = list(p.charsets, 'charsets').map(readCharset)
  const assets: Array<PadAsset> = [
    ...list(p.spriteSets, 'sprites').map(readSpriteSet),
    ...charsets,
    ...list(p.maps, 'maps').map((m) => readMap(m, charsets)),
  ]
  if (new Set(assets.map((a) => a.id)).size !== assets.length)
    throw damaged('two things in it have the same id')
  return { id: text(p.id, 'id'), name: name(p.name, 'C64-Pad'), assets }
}

// --- Checks: the file may have been made or changed by anything

function list(v: unknown, what: string): Array<Raw> {
  if (!Array.isArray(v) || !v.every(isRaw)) throw damaged(`no ${what}`)
  return v
}

function text(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v) throw damaged(`no ${what}`)
  return v
}

/** On one line: names end up in comments. */
const name = (v: unknown, fallback: string) =>
  (typeof v === 'string' && v.replace(/\s+/g, ' ').trim()) || fallback

function number(v: unknown, max: number, what: string, min = 0): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw damaged(what)
  return v
}

const colour = (v: unknown, what: string) => number(v, 15, `colour of ${what}`)

function bytes(v: unknown, length: number, what: string): Uint8Array {
  if (!(v instanceof Uint8Array) || v.length !== length) throw damaged(what)
  return v
}

function readSpriteSet(s: Raw): PadSpriteSet {
  const label = name(s.name, 'Sprites')
  const raw = list(s.sprites, `sprites in ${label}`)
  const sprites = raw.map((r, i): PadSprite => {
    const own = name(r.name, `Sprite ${i}`)
    return {
      id: text(r.id, `id for ${own}`),
      name: own,
      multicolour: r.mode === 'multicolor',
      colour: colour(r.color, own),
      expandX: r.expandX === true,
      expandY: r.expandY === true,
      data: bytes(r.data, 63, `pixels of ${own}`),
    }
  })
  return {
    kind: 'sprites',
    id: text(s.id, `id for ${label}`),
    name: label,
    multicolour1: colour(s.multicolor1, label),
    multicolour2: colour(s.multicolor2, label),
    sprites,
    animations: list(s.animations ?? [], 'animations').map((a, i) => ({
      name: name(a.name, `Animation ${i}`),
      frames: (Array.isArray(a.frames) ? a.frames : [])
        .map((id) => sprites.findIndex((x) => x.id === id))
        .filter((at) => at >= 0),
      speed: number(a.speed, 255, `speed of an animation in ${label}`),
      pingpong: a.mode === 'pingpong',
    })),
  }
}

const MODES: ReadonlyArray<unknown> = ['hires', 'multicolor', 'ecm', 'bitmap']

function readCharset(c: Raw): PadCharset {
  const label = name(c.name, 'Charset')
  if (!MODES.includes(c.mode)) throw damaged(`mode of ${label}`)
  const mode = c.mode as CharsetMode
  const size = c.data instanceof Uint8Array ? c.data.length / 8 : 0
  number(size, mode === 'bitmap' ? 1024 : 256, `chars of ${label}`, 256)
  const multicolour1 = colour(c.multicolor1, label)
  const multicolour2 = colour(c.multicolor2, label)
  const names = Array.isArray(c.attributeNames) ? c.attributeNames : []
  const ecm = Array.isArray(c.ecmBackgrounds) ? c.ecmBackgrounds : []
  return {
    kind: 'charset',
    id: text(c.id, `id for ${label}`),
    name: label,
    mode,
    data: bytes(c.data, size * 8, `chars of ${label}`),
    colours: bytes(c.colors, size, `colours of ${label}`),
    // Not in files from before C64-Pad had bitmaps and attributes.
    screenColours: c.screenColors
      ? bytes(c.screenColors, size, `screen colours of ${label}`)
      : new Uint8Array(size).fill((multicolour1 << 4) | multicolour2),
    attributes: c.attributes
      ? bytes(c.attributes, size, `attributes of ${label}`)
      : new Uint8Array(size),
    attributeNames: Array.from({ length: 16 }, (_, i) =>
      i ? name(names[i], '') : '',
    ),
    background: colour(c.background, label),
    multicolour1,
    multicolour2,
    ecmBackgrounds: [0, 1, 2].map((i) => colour(ecm[i], label)),
  }
}

function readMap(m: Raw, charsets: Array<PadCharset>): PadMap {
  const label = name(m.name, 'Map')
  const charset = charsets.find((c) => c.id === m.charsetId)
  if (!charset) throw damaged(`${label} has no charset`)
  const width = number(m.width, 1024, `width of ${label}`, 1)
  const height = number(m.height, 1024, `height of ${label}`, 1)
  const count = width * height
  // One byte per cell in files from before format 5.
  const cells =
    m.cells instanceof Uint8Array ? Uint16Array.from(m.cells) : m.cells
  const codes = charset.mode === 'ecm' ? 256 : charset.colours.length
  if (
    !(cells instanceof Uint16Array) ||
    cells.length !== count ||
    cells.some((c) => c >= codes)
  )
    throw damaged(`cells of ${label}`)
  return {
    kind: 'map',
    id: text(m.id, `id for ${label}`),
    name: label,
    charset,
    width,
    height,
    cells,
    cellColours: m.cellColors
      ? bytes(m.cellColors, count * 3, `colours of ${label}`)
      : null,
  }
}
