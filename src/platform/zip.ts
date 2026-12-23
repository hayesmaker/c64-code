/**
 * A .zip of a few files, stored (not compressed): the exports are small, and
 * every unzip tool reads stored entries. Names are UTF-8 (flag bit 11).
 */

export interface ZipEntry {
  name: string
  data: string | Uint8Array
  /** A script, that can be run as it is on Linux and macOS. */
  executable?: boolean
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** MS-DOS time and date of `when` (local time, from 1980). */
function dosTime(when: Date): { time: number; date: number } {
  const year = Math.max(1980, when.getFullYear())
  return {
    time:
      (when.getHours() << 11) |
      (when.getMinutes() << 5) |
      Math.floor(when.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  }
}

export function zipFiles(
  entries: ReadonlyArray<ZipEntry>,
  when = new Date(),
): Uint8Array {
  const encoder = new TextEncoder()
  const { time, date } = dosTime(when)
  const files = entries.map((e) => {
    const data = typeof e.data === 'string' ? encoder.encode(e.data) : e.data
    return {
      name: encoder.encode(e.name),
      data,
      crc: crc32(data),
      executable: e.executable,
    }
  })
  const local = files.reduce(
    (n, f) => n + 30 + f.name.length + f.data.length,
    0,
  )
  const central = files.reduce((n, f) => n + 46 + f.name.length, 0)
  const out = new Uint8Array(local + central + 22)
  const view = new DataView(out.buffer)
  let at = 0
  const u16 = (v: number) => {
    view.setUint16(at, v, true)
    at += 2
  }
  const u32 = (v: number) => {
    view.setUint32(at, v, true)
    at += 4
  }
  const offsets: Array<number> = []
  for (const f of files) {
    offsets.push(at)
    u32(0x04034b50) // local file header
    u16(20) // version needed: 2.0
    u16(0x0800) // UTF-8 names
    u16(0) // stored
    u16(time)
    u16(date)
    u32(f.crc)
    u32(f.data.length)
    u32(f.data.length)
    u16(f.name.length)
    u16(0)
    out.set(f.name, at)
    at += f.name.length
    out.set(f.data, at)
    at += f.data.length
  }
  const centralAt = at
  files.forEach((f, i) => {
    u32(0x02014b50) // central directory header
    // Made by: 2.0, on Unix (3) for those with its permissions
    u16(f.executable ? 0x0314 : 20)
    u16(20)
    u16(0x0800)
    u16(0)
    u16(time)
    u16(date)
    u32(f.crc)
    u32(f.data.length)
    u32(f.data.length)
    u16(f.name.length)
    u16(0) // extra
    u16(0) // comment
    u16(0) // disk
    u16(0) // internal attributes
    u32(f.executable ? (0o100755 << 16) >>> 0 : 0) // external attributes
    u32(offsets[i])
    out.set(f.name, at)
    at += f.name.length
  })
  const centralSize = at - centralAt
  u32(0x06054b50) // end of central directory
  u16(0)
  u16(0)
  u16(files.length)
  u16(files.length)
  u32(centralSize)
  u32(centralAt)
  u16(0)
  return out
}
