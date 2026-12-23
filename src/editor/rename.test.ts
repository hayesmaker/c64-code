import { describe, expect, it } from 'vitest'
import { buildProject } from '@/asm/build'
import { badName, changed, planRename, renameAddress, renamed } from './rename'
import { textChanges } from './text-changes'

/** Rename what's at the `|` in the main file; the files after, or the reason. */
function rename(
  marked: string,
  to: string,
  others: Record<string, string> = {},
  { unbuilt = undefined as boolean | undefined, main = 'main.asm' } = {},
) {
  const before = marked.slice(0, marked.indexOf('|')).split('\n')
  const files = Object.entries({
    'main.asm': marked.replace('|', ''),
    ...others,
  }).map(([path, text]) => ({ path, text }))
  const at = {
    file: 'main.asm',
    line: before.length,
    col: (before.at(-1) ?? '').length + 1,
  }
  const built = buildProject({ main, files })
  expect(built.diagnostics).toEqual([])
  const plan = planRename({ files }, built, at)
  if (typeof plan === 'string') return plan
  const places = [
    ...plan.places,
    ...((unbuilt ?? plan.onlyOne) ? plan.unbuilt : []),
  ]
  const after = renamed(files, places, plan.name, to)
  const wrong = changed(
    built,
    buildProject({ main, files: after }),
    places,
    plan.name,
    to,
  )
  if (wrong) return wrong
  const text = Object.fromEntries(
    after.map((f) => [f.path, 'text' in f ? f.text : '']),
  )
  return Object.keys(others).length ? text : text['main.asm']
}

describe('renaming', () => {
  it.each([
    [
      'a label, and not its namesake',
      'a: {\nlo|op: jmp loop\n}\nb: {\nloop: jmp loop\n}\n jmp a.loop\n',
      'a: {\nagain: jmp again\n}\nb: {\nloop: jmp loop\n}\n jmp a.again\n',
    ],
    [
      'several on a line',
      '.const N| = 2\n .byte N, N+N, 1 // N\n .text "N"\n',
      '.const again = 2\n .byte again, again+again, 1 // N\n .text "N"\n',
    ],
    [
      'a named multi label',
      '!a|: nop\n bne !a-\n',
      '!again: nop\n bne !again-\n',
    ],
    [
      'a macro and a use before it',
      ' M(1)\n.macro |M(n) { lda #n }\n',
      ' again(1)\n.macro again(n) { lda #n }\n',
    ],
    [
      'a parameter',
      '.macro M(n) { lda #|n }\n M(1)\n',
      '.macro M(again) { lda #again }\n M(1)\n',
    ],
    [
      'a namespace opened twice',
      '.namespace |n {\n.label a = 5\n}\n.namespace n {\n.label b = 6\n}\n lda n.a\n lda n.b\n',
      '.namespace again {\n.label a = 5\n}\n.namespace again {\n.label b = 6\n}\n lda again.a\n lda again.b\n',
    ],
    [
      'a label on an argument',
      ' inc |v\n lda v:#0\n',
      ' inc again\n lda again:#0\n',
    ],
    [
      'one written with @',
      '@en|d: rts\n jmp @end\n',
      '@again: rts\n jmp @again\n',
    ],
    [
      'a variable that changes',
      '.var |i = 1\n.eval i++\n.eval i = i + 1\n .byte i\n',
      '.var again = 1\n.eval again++\n.eval again = again + 1\n .byte again\n',
    ],
    [
      'names in code that isn’t assembled',
      '.const |C = 1\n lda #C\n#if DEBUG\n lda #C\n#else\n ldx #C\n#endif\n.macro Unused() { lda #C }\n',
      '.const again = 1\n lda #again\n#if DEBUG\n lda #again\n#else\n ldx #again\n#endif\n.macro Unused() { lda #again }\n',
    ],
    [
      'but not fields, options or directives of that name',
      '.const |start = 1\n.struct P { start }\n.var p = P(3)\n .byte start, p.start\n.segmentdef S [start=$2000]\n',
      '.const again = 1\n.struct P { start }\n.var p = P(3)\n .byte again, p.start\n.segmentdef S [start=$2000]\n',
    ],
    [
      'with Windows line ends',
      ' jmp e|nd\r\nend: rts\r\n',
      ' jmp again\r\nagain: rts\r\n',
    ],
  ])('%s', (_, source, want) => expect(rename(source, 'again')).toBe(want))

  it('works across files, and leaves files that aren’t used alone', () => {
    expect(
      rename('#import "a.asm"\n jmp e|nd\n', 'done', {
        'a.asm': 'end: rts\n',
        'other.asm': 'end: rts\n',
        'notes.md': 'the end\n',
      }),
    ).toEqual({
      'main.asm': '#import "a.asm"\n jmp done\n',
      'a.asm': 'done: rts\n',
      'other.asm': 'end: rts\n',
      'notes.md': 'the end\n',
    })
  })

  it('works across the programs of a build list, through a .sym file', () => {
    const files = {
      'all.build': 'main.asm -symbolfile\ntwo.asm\n',
      'two.asm': '#import "main.sym"\n*=$2000\n jmp end\n',
      // From an earlier build, and not used
      'main.sym': '.label old=$1\n.label end=$2\n',
    }
    expect(
      rename('*=$1000\nen|d: rts\n', 'done', files, { main: 'all.build' }),
    ).toEqual({
      ...files,
      'main.asm': '*=$1000\ndone: rts\n',
      'two.asm': '#import "main.sym"\n*=$2000\n jmp done\n',
    })
  })

  it.each([
    ['taken', 'a|: nop\nb: jmp a\n', /already defined/],
    [
      'would hide another',
      'b: nop\nouter: {\na|: jmp b\n}\n',
      /already means something else/,
    ],
    [
      'would be hidden',
      'a|: nop\nouter: {\nb: jmp a\n}\n',
      /already means something else/,
    ],
  ])('refuses a name that is %s', (_, source, want) =>
    expect(rename(source, 'b')).toMatch(want),
  )

  it('refuses what would change the program', () => {
    expect(
      rename('.namespace n| {\n .text getNamespace()\n}\n', 'other'),
    ).toMatch(/change the program/)
  })

  it('doesn’t guess between namesakes in code that isn’t assembled', () => {
    const source = (at: string) =>
      `a: {\nloop: jmp loop\n}\nb: {\nloop: jmp loop\n}\n.macro M() { jmp ${at} }\n`
    expect(rename(source('lo|op'), 'x')).toMatch(/several called ‘loop’/)
    expect(rename(source('loop').replace('loop', 'lo|op'), 'x')).toBe(
      source('loop').replace('loop: jmp loop', 'x: jmp x'),
    )
  })

  it('says what can’t be a name', () => {
    expect(badName('2x')).toBeDefined()
    expect(badName('a b')).toBeDefined()
    expect(badName('LDA')).toMatch(/instruction/)
    expect(badName('_ok2')).toBeUndefined()
  })
})

describe('renameAddress', () => {
  it('changes whole names only', () => {
    const list = (name: string) => [
      { name, kind: 'label' as const, value: 1 },
      { name: `${name}.in`, kind: 'label' as const, value: 2 },
    ]
    const to = (where: string) => renameAddress(where, list('a'), list('b'))
    expect(to('a.in + 1')).toBe('b.in + 1')
    expect(to('a')).toBe('b')
    expect(to('$d020')).toBe('$d020')
    expect(to('ab')).toBe('ab')
  })
})

describe('textChanges', () => {
  it.each([
    ['a jmp x\nb\nc jmp x', 'a jmp yy\nb\nc jmp yy', 2],
    ['aaa', 'aa', 1],
    ['one\ntwo', 'one\nand\ntwo', 1],
    ['same', 'same', 0],
    ['', 'new\n', 1],
  ])('%j to %j', (before, after, count) => {
    const changes = textChanges(before, after)
    expect(changes).toHaveLength(count)
    let text = before
    for (const c of [...changes].reverse())
      text = text.slice(0, c.from) + c.insert + text.slice(c.to)
    expect(text).toBe(after)
  })
})
