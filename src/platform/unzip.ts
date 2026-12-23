/** Read a .zip: stored and deflated entries, which covers every common tool. */

const MAX_TOTAL = 64 * 1024 * 1024

export async function unzip(
  zip: Uint8Array,
): Promise<Array<{ path: string; bytes: Uint8Array }>> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = zip.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not a .zip file')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const out: Array<{ path: string; bytes: Uint8Array }> = []
  let total = 0
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || view.getUint32(at, true) !== 0x02014b50)
      throw new Error('This .zip is damaged')
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const packed = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const path = new TextDecoder().decode(
      zip.subarray(at + 46, at + 46 + nameLength),
    )
    at +=
      46 +
      nameLength +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true)
    if (path.endsWith('/')) continue
    if (flags & 1) throw new Error('This .zip has a password')
    total += size
    if (total > MAX_TOTAL) throw new Error('This .zip is too big')
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true)
    const data = zip.slice(start, start + packed)
    if (method === 0) out.push({ path, bytes: data })
    else if (method === 8) out.push({ path, bytes: await inflate(data, size) })
    else throw new Error(`${path} is packed in a way this can't read`)
  }
  return out
}

/** Stops at the size the zip promised, so a small file can't unpack into a huge one. */
async function inflate(data: Uint8Array<ArrayBuffer>, size: number) {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader()
  const out = new Uint8Array(size)
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > size) {
      await reader.cancel()
      throw new Error('This .zip is damaged')
    }
    out.set(value, at)
    at += value.length
  }
  return out
}
