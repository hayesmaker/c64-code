import { sectorIndex } from '@/asm/disk'

/** Disks and tapes, to find the program that a C64 would start from them. */
export type ImageKind = 'd64' | 'd81' | 'tap'

const D64_SIZES = [174848, 175531, 196608, 197376]
const D81_SIZE = 819200
const TAP = 'C64-TAPE-RAW'

export function imageKind(bytes: Uint8Array): ImageKind | undefined {
  if (D64_SIZES.includes(bytes.length)) return 'd64'
  if (bytes.length === D81_SIZE) return 'd81'
  return [...TAP].every((ch, i) => bytes.at(i) === ch.charCodeAt(0))
    ? 'tap'
    : undefined
}

/** The first program on a disk or a tape, as a PRG. */
export function firstProgram(bytes: Uint8Array): Uint8Array | undefined {
  const kind = imageKind(bytes)
  if (kind === 'tap') return fromTape(bytes)
  if (kind === 'd64') return fromDisk(bytes, sectorIndex, [18, 1])
  if (kind === 'd81')
    return fromDisk(bytes, (track, s) => (track - 1) * 40 + s, [40, 3])
  return undefined
}

function fromDisk(
  disk: Uint8Array,
  index: (track: number, sector: number) => number,
  directory: [number, number],
): Uint8Array | undefined {
  /** The sectors of a chain; a damaged one could go round for ever. */
  const chain = (from: [number, number]) => {
    const out: Array<Uint8Array> = []
    let [track, sector] = from
    while (track && out.length < disk.length / 256) {
      const at = index(track, sector) * 256
      if (at + 256 > disk.length) break
      out.push(disk.subarray(at, at + 256))
      ;[track, sector] = disk.subarray(at, at + 2)
    }
    return out
  }
  for (const sector of chain(directory))
    for (let at = 0; at < 256; at += 32) {
      const [type, track, first] = sector.subarray(at + 2, at + 5)
      if ((type & 0x8f) !== 0x82 || !track) continue
      const parts = chain([track, first]).map((s) =>
        s.subarray(2, s[0] ? 256 : s[1] + 1),
      )
      return join(parts)
    }
  return undefined
}

function join(parts: Array<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Bytes counted down in front of each block, for the C64 to get in step. */
const COUNTDOWN = 9

/** Only as the C64 itself saves: a fast loader has a format of its own. */
function fromTape(tap: Uint8Array): Uint8Array | undefined {
  const blocks = tapeBlocks(tap)
  // Everything is there twice: the header, then the program
  const header = blocks.at(0)
  const program = blocks.at(2)
  if (!header || !program || (header[0] !== 1 && header[0] !== 3))
    return undefined
  return Uint8Array.from([header[1], header[2], ...program])
}

function tapeBlocks(tap: Uint8Array): Array<Array<number>> {
  const blocks: Array<Array<number>> = []
  let block: Array<number> = []
  /** 0 is short, 1 medium and 2 long. */
  const pulse = (i: number) => (tap[i] < 0x39 ? 0 : tap[i] < 0x4c ? 1 : 2)
  let i = 20
  while (i + 1 < tap.length && blocks.length < 4) {
    if (tap[i] === 0) i += 4
    else if (pulse(i) !== 2) i++
    else if (pulse(i + 1) === 0) {
      // The end, after a byte to check the others with
      if (block.slice(COUNTDOWN).reduce((sum, b) => sum ^ b, 0) !== 0) return []
      blocks.push(block.slice(COUNTDOWN, -1))
      block = []
      i += 2
    } else {
      let byte = 0
      for (let bit = 0; bit < 8; bit++)
        if (pulse(i + 2 + bit * 2) === 1) byte |= 1 << bit
      block.push(byte)
      i += 20
    }
  }
  return blocks
}
