import type { PadAsset, PadCharset, PadMap } from './pad-file'

const drawn = (bytes: Uint8Array) => bytes.some(Boolean)

/** For each screen code or tile, whether it's more than background. */
function drawnCodes({ mode, data, colours }: PadCharset): Array<boolean> {
  return Array.from(colours, (_, code) => {
    const char = mode === 'ecm' ? code & 63 : code
    const background = mode === 'ecm' && code > 63
    return background || drawn(data.subarray(char * 8, char * 8 + 8))
  })
}

/** Nothing has been drawn in it yet, like those a new C64-Pad project has. */
export function isEmpty(asset: PadAsset): boolean {
  if (asset.kind === 'sprites') return !asset.sprites.some((s) => drawn(s.data))
  if (asset.kind === 'charset') return !drawn(asset.data)
  const codes = drawnCodes(asset.charset)
  return !asset.cells.some((c) => codes[c])
}

/** The part of a map to show on one screen: its corner, unless that's bare. */
export function bestView(map: PadMap): { left: number; top: number } {
  const { width, height, cells } = map
  const codes = drawnCodes(map.charset)
  const columns = Math.min(40, width)
  const rows = Math.min(25, height)
  // How many cells are drawn above and to the left of each place
  const line = width + 1
  const sums = new Uint32Array(line * (height + 1))
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      sums[(y + 1) * line + x + 1] =
        sums[y * line + x + 1] +
        sums[(y + 1) * line + x] -
        sums[y * line + x] +
        (codes[cells[y * width + x]] ? 1 : 0)
  const count = (left: number, top: number) =>
    sums[(top + rows) * line + left + columns] -
    sums[top * line + left + columns] -
    sums[(top + rows) * line + left] +
    sums[top * line + left]
  let best = { left: 0, top: 0 }
  let most = count(0, 0)
  const corner = most
  for (let top = 0; top <= height - rows; top++)
    for (let left = 0; left <= width - columns; left++)
      if (count(left, top) > most) {
        best = { left, top }
        most = count(left, top)
      }
  return corner * 2 >= most ? { left: 0, top: 0 } : best
}
