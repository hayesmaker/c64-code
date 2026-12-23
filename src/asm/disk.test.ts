import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { crc32 } from '@/platform/zip'
import { assemble } from './assembler'

const run = (text: string) =>
  assemble({
    main: 'game.asm',
    readFile: (path) =>
      path === 'game.asm' ? new TextEncoder().encode(text) : undefined,
  })
const mistake = (text: string) => run(text).diagnostics.at(0)?.message

describe('.disk', () => {
  // npm run conformance compares the disks with KickAssembler's
  it('makes the same disks as before', () => {
    const { ok, files } = run(
      readFileSync('src/asm/__fixtures__/disk/disk.asm', 'utf8'),
    )
    expect(ok).toBe(true)
    expect(files.map((f) => [f.name, f.bytes.length, crc32(f.bytes)]))
      .toMatchInlineSnapshot(`
      [
        [
          "game.d64",
          174848,
          3676002368,
        ],
        [
          "full.d64",
          196608,
          2437799175,
        ],
      ]
    `)
  })

  it('lists where files are with showInfo', () => {
    const { output } = run(`.disk [filename="a.d64", showInfo] {
      [name="A", segments="S"], [name="B", segments="S"] }
.segmentdef S [start=$1000]
.segment S
  .fill 300, 0`)
    expect(output).toEqual([
      "Info for disk 'UNNAMED'",
      '  "A", sectors=2, startTS=1:0',
      '  "B", sectors=2, startTS=1:20',
    ])
  })

  it('explains mistakes', () => {
    const file = (settings: string) =>
      `.disk [filename="a.d64"] {[${settings}]}`
    expect(mistake('.disk [name="A"] {}')).toContain('needs a filename')
    expect(mistake(file('type="prg"'))).toContain('needs a name')
    expect(mistake(file('name="A", type="exe"'))).toContain("'exe'")
    expect(mistake(file('name="A", colour=1'))).toContain("'colour'")
    expect(mistake(file('name="A", segments="No"'))).toContain("'No'")
    expect(mistake('.disk [filename="a", format="amiga"] {}')).toContain(
      "'amiga'",
    )
    expect(mistake('.disk Special [filename="a"] {}')).toContain('plugin')
    const files = Array(4).fill('[name="A", segments="S"]').join()
    expect(
      mistake(`.disk [filename="a.d64"] {${files}}
.segmentdef S [start=0]
.segment S
  .fill 50000, 0`),
    ).toContain('fit on the disk')
  })
})
