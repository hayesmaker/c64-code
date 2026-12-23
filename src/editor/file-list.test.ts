import { describe, expect, it } from 'vitest'
import { StringStream } from '@codemirror/language'
import { token } from './build-list-language'
import { folderTree } from './file-tree'

/** The pieces of a line with their colours, joined where those are the same. */
function colours(line: string): Array<string> {
  const state = { word: null, quote: null, first: true, next: null }
  const stream = new StringStream(line, 4, 4)
  const out: Array<[string, string | null]> = []
  while (!stream.eol()) {
    stream.start = stream.pos
    const style = token(stream, state)
    const last = out.at(-1)
    if (last && last[1] === style) last[0] += stream.current()
    else out.push([stream.current(), style])
  }
  return out.flatMap(([text, style]) => (style ? [`${style} ${text}`] : []))
}

describe('colours of a build list', () => {
  it('has a file, with wildcards, and options', () => {
    expect(
      colours('src/levels/*.asm -odir build -symbolfile // all of them'),
    ).toEqual([
      'labelName src/levels/',
      'number *',
      'labelName .asm',
      'keyword -odir',
      'string build',
      'keyword -symbolfile',
      'comment // all of them',
    ])
  })

  it('has names, values and quotes', () => {
    expect(colours('"my game.asm" -define FAST :LIVES="5 or 6" -oops')).toEqual(
      [
        'labelName "my game.asm"',
        'keyword -define',
        'atom FAST',
        'atom :LIVES',
        'string ="5 or 6"',
      ],
    )
  })

  it('has comments only where a word could be', () => {
    expect(colours('# all')).toEqual(['comment # all'])
    expect(colours('a#b//c.asm -libdir x//y')).toEqual([
      'labelName a#b//c.asm',
      'keyword -libdir',
      'string x//y',
    ])
  })
})

describe('the file list', () => {
  it('puts folders inside folders, even those without files', () => {
    const tree = folderTree(
      ['b/c/d.asm', 'a/x.asm', 'main.asm'].map((path) => ({ path, text: '' })),
    )
    expect(tree.files.map((f) => f.path)).toEqual(['main.asm'])
    expect(tree.folders.map((f) => f.path)).toEqual(['a/', 'b/'])
    expect(tree.folders[1].files).toEqual([])
    expect(tree.folders[1].folders[0]).toMatchObject({
      path: 'b/c/',
      files: [{ path: 'b/c/d.asm' }],
    })
  })
})
