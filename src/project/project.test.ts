import { describe, expect, it } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { MANIFEST, commonFolder, exportZip, importProject } from './archive'
import {
  addFile,
  cleanPath,
  createProject,
  deleteFile,
  fileFromBytes,
  guessMain,
  renameFile,
  setText,
} from './project'
import { crc32 } from '@/platform/zip'
import { unzip } from '@/platform/unzip'

const bytes = (s: string) => new TextEncoder().encode(s)

describe('files', () => {
  const p = createProject({ name: 'P' })

  it('keeps the main file when it is renamed, and refuses to delete it', () => {
    const renamed = renameFile(p, 'main.asm', 'src/game.asm')
    expect(renamed.main).toBe('src/game.asm')
    expect(() => deleteFile(renamed, 'src/game.asm')).toThrow(
      /can't be deleted/,
    )
  })

  it('refuses two files with one name, and paths outside the project', () => {
    expect(() => addFile(p, './main.asm')).toThrow(/already a file/)
    expect(() => cleanPath('../x.asm')).toThrow(/outside/)
    expect(() => cleanPath(' / ')).toThrow(/needs a name/)
  })

  it('is the same project when nothing changed', () => {
    const text = 'x'
    const once = setText(p, 'main.asm', text)
    expect(setText(once, 'main.asm', text)).toBe(once)
  })

  it('tells text from binary, and reads Latin-1 source', () => {
    expect(fileFromBytes('a.asm', bytes('nop'))).toEqual({
      path: 'a.asm',
      text: 'nop',
    })
    expect(fileFromBytes('a.prg', bytes('nop'))).toHaveProperty('bytes')
    expect(fileFromBytes('a.asm', Uint8Array.of(0x2f, 0x2f, 0xe9))).toEqual({
      path: 'a.asm',
      text: '//é',
    })
  })
})

describe('guessMain', () => {
  const source = (path: string, text = '') => ({ path, text })
  it('prefers main.asm, then the file nothing imports', () => {
    expect(guessMain([source('a.asm'), source('src/main.asm')])).toBe(
      'src/main.asm',
    )
    expect(
      guessMain([
        source('music.asm', ' nop'),
        source('tilt.asm', '#import "music.asm"'),
      ]),
    ).toBe('tilt.asm')
  })
})

describe('zip', () => {
  it('brings a project back as it was', async () => {
    const p = createProject({
      name: 'Tilt',
      files: [
        { path: 'src/tilt.asm', text: '#import "a.asm"' },
        { path: 'src/a.asm', text: ' nop // é' },
        { path: 'bin/x.bin', bytes: Uint8Array.of(0, 255, 7) },
      ],
      main: 'src/a.asm',
    })
    const back = await importProject('Other', [
      { path: 'Tilt.zip', bytes: exportZip(p) },
    ])
    expect(back).toMatchObject({
      name: 'Tilt',
      main: 'src/a.asm',
      files: p.files,
    })
    expect(back.id).not.toBe(p.id)
  })

  it('reads a folder, without what is not part of the program', async () => {
    const p = await importProject('game', [
      { path: 'game/src/main.asm', bytes: bytes(' nop') },
      { path: 'game/data/a.bin', bytes: Uint8Array.of(1) },
      { path: 'game/.git/config', bytes: bytes('x') },
    ])
    expect(p.files.map((f) => f.path)).toEqual(['data/a.bin', 'src/main.asm'])
    expect(p.main).toBe('src/main.asm')
  })

  it('finds the folder everything is in', () => {
    expect(commonFolder(['a/b/c.asm', 'a/b/d/e.asm'])).toBe('a/b/')
    expect(commonFolder(['a.asm', 'b/c.asm'])).toBe('')
  })

  it('reads compressed entries, and stops at the size they promise', async () => {
    const text = bytes('nop\n'.repeat(500))
    expect(await unzip(deflated('a.asm', text, text.length))).toEqual([
      { path: 'a.asm', bytes: text },
    ])
    await expect(unzip(deflated('a.asm', text, 10))).rejects.toThrow(/damaged/)
  })

  it('refuses things that are not a project', async () => {
    await expect(
      importProject('x', [
        { path: 'x.zip', bytes: bytes('not a zip at all, really') },
      ]),
    ).rejects.toThrow(/not a .zip/)
    await expect(
      importProject('x', [{ path: 'x.bin', bytes: Uint8Array.of(0) }]),
    ).rejects.toThrow(/no source files/)
    expect(MANIFEST).toBe('c64code.json')
  })
})

/** A zip with one deflated entry that claims to unpack to `size` bytes. */
function deflated(name: string, data: Uint8Array, size: number): Uint8Array {
  const packed = deflateRawSync(data)
  const n = bytes(name)
  const out = Buffer.alloc(30 + n.length + packed.length + 46 + n.length + 22)
  const common = (at: number) => {
    out.writeUInt16LE(8, at)
    out.writeUInt32LE(crc32(data), at + 6)
    out.writeUInt32LE(packed.length, at + 10)
    out.writeUInt32LE(size, at + 14)
    out.writeUInt16LE(n.length, at + 18)
  }
  out.writeUInt32LE(0x04034b50, 0)
  common(8)
  out.set(n, 30)
  out.set(packed, 30 + n.length)
  const central = 30 + n.length + packed.length
  out.writeUInt32LE(0x02014b50, central)
  common(central + 10)
  out.set(n, central + 46)
  const end = central + 46 + n.length
  out.writeUInt32LE(0x06054b50, end)
  out.writeUInt16LE(1, end + 10)
  out.writeUInt32LE(central, end + 16)
  return new Uint8Array(out)
}
