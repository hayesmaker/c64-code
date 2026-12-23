import { AsmError } from './types'

/**
 * What `.disk` makes: a .d64 image, laid out sector by sector the way
 * KickAssembler does it.
 */
export interface DiskFile {
  /** Name and type; the type can end in < for a locked file. */
  name: string
  type: string
  /** With its load address, if it has one. */
  bytes: Uint8Array
  hide: boolean
  interleave?: number
}

export interface DiskOptions {
  name: string
  id: string
  format: string
  interleave: number
  dontSplitFilesOverDir: boolean
  storeFilesInDir: boolean
}

export const DISK_DEFAULTS: DiskOptions = {
  name: 'UNNAMED',
  id: '   2A',
  format: 'commodore',
  interleave: 10,
  dontSplitFilesOverDir: false,
  storeFilesInDir: false,
}

const DIR_TRACK = 18
const PER_SECTOR = 254
const PADDING = 0xa0
const TYPES = ['del', 'seq', 'prg', 'usr', 'rel']

/** Tracks, and where tracks past the 35th are in the list of free sectors. */
const FORMATS: Record<string, { tracks: number; more: number } | undefined> = {
  commodore: { tracks: 35, more: 0 },
  speeddos: { tracks: 40, more: 0xb0 },
  dolphindos: { tracks: 40, more: 0xc4 },
}

export const sectorsOn = (track: number) =>
  track < 18 ? 21 : track < 25 ? 19 : track < 31 ? 18 : 17

/** The number of a sector, counted from the start of the disk. */
export function sectorIndex(track: number, sector: number): number {
  let n = sector
  for (let t = 1; t < track; t++) n += sectorsOn(t)
  return n
}

export function typeByte(type: string): number {
  const locked = type.endsWith('<')
  const i = TYPES.indexOf((locked ? type.slice(0, -1) : type).toLowerCase())
  if (i < 0)
    throw new AsmError(
      `There is no file type '${type}' (try ${TYPES.join(', ')}, and < after it for a locked file)`,
    )
  return 0x80 | i | (locked ? 0x40 : 0)
}

export function formatOf(name: string) {
  const format = Object.hasOwn(FORMATS, name) ? FORMATS[name] : undefined
  if (!format)
    throw new AsmError(
      `There is no disk format '${name}' (try ${Object.keys(FORMATS).join(', ')})`,
    )
  return format
}

export function makeDisk(
  files: Array<DiskFile>,
  options: DiskOptions,
): {
  disk: Uint8Array
  /** Where the files are, for `showInfo`. */
  info: Array<string>
} {
  const info: Array<string> = []
  const { tracks, more } = formatOf(options.format)
  const disk = new Uint8Array(sectorIndex(tracks + 1, 0) * 256)
  const at = (track: number, sector: number) => {
    const from = sectorIndex(track, sector) * 256
    return disk.subarray(from, from + 256)
  }
  const free = Array.from({ length: tracks + 1 }, (_, t) =>
    Array.from({ length: t ? sectorsOn(t) : 0 }, () => true),
  )
  const full = (track: number) => !free[track].includes(true)

  // The directory first, so files keep out of it. As in KickAssembler, its
  // last sector is followed by another that's taken but not used when full.
  const shown = files.filter((f) => !f.hide)
  const taken = Math.floor(shown.length / 8) + 1
  if (taken >= sectorsOn(DIR_TRACK)) throw new AsmError('The directory is full')
  free[DIR_TRACK].fill(false, 0, taken + 1)
  const used = Math.ceil(shown.length / 8)
  for (let i = 1; i <= used; i++)
    at(DIR_TRACK, i).set(i < used ? [DIR_TRACK, i + 1] : [0, 0xff])

  let track = 1
  let sector = 0
  const usable = (t: number) => t !== DIR_TRACK || options.storeFilesInDir
  const roomBefore = (from: number, to: number) => {
    let n = 0
    for (let t = from; t < to; t++) n += free[t].filter(Boolean).length
    return n
  }
  const find = () => {
    while (track <= tracks && (!usable(track) || full(track))) {
      track++
      sector = 0
    }
    if (track > tracks) throw new AsmError('The files don’t fit on the disk')
    sector %= sectorsOn(track)
    while (!free[track][sector]) sector = (sector + 1) % sectorsOn(track)
  }
  let entry = 0
  for (const f of files) {
    const count = Math.ceil(f.bytes.length / PER_SECTOR)
    let start = [0, 0]
    if (
      options.dontSplitFilesOverDir &&
      !options.storeFilesInDir &&
      track < DIR_TRACK &&
      count > roomBefore(track, DIR_TRACK)
    ) {
      track = DIR_TRACK + 1
      sector = 0
    }
    let before: Uint8Array | undefined
    // What KickAssembler leaves for an empty file at the very beginning
    if (!count && track === 1 && sector === 0) at(1, 0)[1] = 1
    for (let i = 0; i < count; i++) {
      find()
      free[track][sector] = false
      const here = at(track, sector)
      const part = f.bytes.subarray(i * PER_SECTOR, (i + 1) * PER_SECTOR)
      here.set(part, 2)
      here[1] = part.length + 1
      if (before) before.set([track, sector])
      else start = [track, sector]
      before = here
      sector += f.interleave ?? options.interleave
      if (sector >= sectorsOn(track)) sector -= sectorsOn(track)
    }
    info.push(`  "${f.name}", sectors=${count}, startTS=${start.join(':')}`)
    if (f.hide) continue
    const slot = at(DIR_TRACK, 1 + (entry >> 3)).subarray(
      (entry & 7) * 32,
      (entry & 7) * 32 + 32,
    )
    entry++
    slot[2] = typeByte(f.type)
    slot.set(start, 3)
    slot.set(padded(f.name, 16), 5)
    slot.set([count & 0xff, count >> 8], 30)
  }

  const header = at(DIR_TRACK, 0)
  header.set([DIR_TRACK, 1, 0x41])
  for (let t = 1; t <= tracks; t++) {
    const map = free[t].reduce((n, yes, i) => (yes ? n | (1 << i) : n), 0)
    header.set(
      [
        free[t].filter(Boolean).length,
        map & 0xff,
        (map >> 8) & 0xff,
        (map >> 16) & 0xff,
      ],
      t <= 35 ? t * 4 : more + (t - 36) * 4,
    )
  }
  header.fill(PADDING, 0x90, 0xab)
  header.set(padded(options.name, 16), 0x90)
  header.set(padded(options.id, 5), 0xa2)
  return { disk, info }
}

/** As they are: in KickAssembler, names on disks aren't converted. */
function padded(text: string, length: number): Uint8Array {
  const out = new Uint8Array(length).fill(PADDING)
  ;[...text.slice(0, length)].forEach((ch, i) => {
    out[i] = ch.charCodeAt(0)
  })
  return out
}
