import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { completions } from './asm-language'
import { CodeIndex, fileAt, wordAt } from './code-index'
import { buildProject } from '@/asm/build'

/** A project whose main file has a `|` where the cursor is. */
function open(marked: string, others: Record<string, string> = {}) {
  const at = marked.indexOf('|')
  const text = marked.replace('|', '')
  const before = marked.slice(0, at).split('\n')
  const project = {
    main: 'main.asm',
    files: Object.entries({ 'main.asm': text, ...others }).map(
      ([path, source]) => ({ path, text: source }),
    ),
  }
  const place = {
    file: 'main.asm',
    line: before.length,
    col: (before.at(-1) ?? '').length + 1,
  }
  const result = buildProject(project)
  return { project, place, result, index: new CodeIndex(result) }
}

const goTo = (marked: string, others?: Record<string, string>) => {
  const { project, place, index } = open(marked, others)
  const d = index.definition(project, place)
  return d && `${d.file}:${d.line}:${d.col} ${d.kind}`
}

describe('go to definition', () => {
  it.each([
    [
      'a label further down',
      ' jmp en|d\n nop\nend: rts\n',
      'main.asm:3:1 label',
    ],
    ['from the end of the name', ' jmp end|\nend: rts\n', 'main.asm:2:1 label'],
    [
      'the label of the scope it is in',
      'one: {\nloop: jmp loop\n}\ntwo: {\nloop: jmp lo|op\n}\n',
      'main.asm:5:1 label',
    ],
    [
      'a label inside another',
      ' jmp one.lo|op\none: {\n nop\nloop: rts\n}\nloop: rts\n',
      'main.asm:4:1 label',
    ],
    ['a multi label', '!: nop\n!: nop\n bne |!--\n', 'main.asm:1:1 label'],
    ['a named multi label', '!a: nop\n bne !|a-\n', 'main.asm:1:1 label'],
    ['a constant', '.const A = 1\n lda #|A\n', 'main.asm:1:8 const'],
    ['a variable being set', '.var a = 1\n.eval |a = 2\n', 'main.asm:1:6 var'],
    ['a macro', ' M|(1)\n.macro M(n) { lda #n }\n', 'main.asm:2:8 macro'],
    [
      'a parameter',
      '.macro M(m, n) { lda #|n }\n M(1, 2)\n',
      'main.asm:1:13 parameter',
    ],
    [
      'a function',
      '.function f(x) { .return x }\n lda #|f(1)\n',
      'main.asm:1:11 function',
    ],
    [
      'a pseudocommand',
      '.pseudocommand put a { sta a }\n |put $10\n',
      'main.asm:1:16 pseudocommand',
    ],
    ['an enum name', '.enum { a, b }\n lda #|b\n', 'main.asm:1:12 const'],
    [
      'a name in a namespace',
      '.namespace n {\n.label a = 5\n}\n lda n.|a\n',
      'main.asm:2:8 label',
    ],
    [
      'a namespace',
      '.namespace n {\n.label a = 5\n}\n lda |n.a\n',
      'main.asm:1:12 namespace',
    ],
    ['a label on an argument', ' inc |v\n lda v:#0\n', 'main.asm:2:6 label'],
    ['the definition itself', 'en|d: rts\n', 'main.asm:1:1 label'],
    [
      'a name in a macro nobody calls',
      'end: rts\n.macro M() { jmp en|d }\n',
      'main.asm:1:1 label',
    ],
  ])('finds %s', (_, source, want) => expect(goTo(source)).toBe(want))

  it('finds names in other files', () => {
    expect(
      goTo('#import "a.asm"\n jmp e|nd\n', { 'a.asm': 'end: rts\n' }),
    ).toBe('a.asm:1:1 label')
  })

  it('finds nothing where there is nothing', () => {
    expect(goTo(' ld|a #1\n')).toBeUndefined()
    expect(goTo('| rts\n')).toBeUndefined()
  })

  it('keeps up with lines added since the build', () => {
    const { index, project, place } = open(' jmp e|nd\nend: rts\n')
    const files = [{ path: 'main.asm', text: `\n\n${project.files[0].text}` }]
    const d = index.definition({ files }, { ...place, line: 3 })
    expect(d?.line).toBe(4)
  })

  it('opens the file an import names', () => {
    const { project, place } = open('#import "li|b/a.asm"\n', {
      'lib/a.asm': ' nop\n',
    })
    expect(fileAt(project, place)).toBe('lib/a.asm')
  })
})

describe('uses', () => {
  it('lists each once, and none of a namesake', () => {
    const { index, project, place } = open(
      'a: {\nlo|op: jmp loop\n}\nb: {\nloop: jmp loop\n}\n jmp a.loop\n',
    )
    const d = index.definition(project, place)
    expect(d && index.uses(d).map((u) => `${u.line}:${u.col}`)).toEqual([
      '2:1',
      '2:11',
      '7:8',
    ])
  })

  it('counts a use in a macro once however often it runs', () => {
    const { index, project, place } = open(
      '.const |C = 1\n.macro M() { lda #C }\n M()\n M()\n',
    )
    const d = index.definition(project, place)
    expect(d && index.uses(d)).toHaveLength(2)
  })
})

describe('help', () => {
  const help = (marked: string) => {
    const { index, project, place } = open(marked)
    return index.help(project, place)
  }

  it('says which form of an instruction the line uses', () => {
    const h = help('*=$1000\n l|da $1234,x\n')
    expect(h).toMatchObject({ k: 'opcode', help: { does: 'Load A' } })
    expect(h?.k === 'opcode' && [...h.used]).toEqual([0xbd])
  })

  it('gives a name its value and comment', () => {
    expect(help('// Wait here\n// ---------\nend: jmp e|nd\n')).toMatchObject({
      definition: { name: 'end', value: 0x2000 },
      comment: 'Wait here',
    })
    expect(help('.const A = 3 // apples\n lda #|A\n')).toMatchObject({
      comment: 'apples',
    })
  })

  it('leaves out a value that changes', () => {
    const h = help('.macro M() { x|x: jmp xx }\n M()\n M()\n')
    expect(h?.k === 'name' && h.definition.value).toBeUndefined()
  })

  it('says nothing about words in comments', () => {
    expect(help(' nop // l|da\n')).toBeUndefined()
  })
})

describe('wordAt', () => {
  it('reads names and multi labels', () => {
    expect(wordAt(' bne !loop-', 8)).toBe('!loop-')
    expect(wordAt(' jmp a.b', 9)).toBe('b')
    expect(wordAt(' lda #$10', 8)).toBeUndefined()
    expect(wordAt(' sta $adc0', 8)).toBeUndefined()
    expect(wordAt(' sta $d0,x', 10)).toBe('x')
  })
})

describe('completion', () => {
  const suggest = (marked: string) => {
    const { result } = open(
      'loop: nop\n.macro Fill(a, b) { }\nouter: { inner: nop }\n|',
    )
    const pos = marked.indexOf('|')
    const state = EditorState.create({ doc: marked.replace('|', '') })
    const found = completions(() => result)(
      new CompletionContext(state, pos, false),
    )
    return found?.options.map((o) => o.label)
  }

  it('offers what fits the place', () => {
    expect(suggest(' ld|')).toEqual(expect.arrayContaining(['lda', 'Fill']))
    expect(suggest(' ld|')).not.toContain('loop')
    expect(suggest('here: ld|')).toContain('lda')
    expect(suggest(' LD|')).toContain('LDA')
    expect(suggest(' jmp lo|')).toEqual(
      expect.arrayContaining(['loop', 'outer.inner']),
    )
    expect(suggest(' jmp lo|')).not.toContain('lda')
    expect(suggest(' .byt|')).toContain('.byte')
  })

  it('goes away once the name is complete, so Enter makes a new line', () => {
    expect(suggest(' rts|')).toBeUndefined()
    expect(suggest(' jmp loop|')).toBeUndefined()
  })

  it('stays out of comments and strings', () => {
    expect(suggest(' nop // lo|')).toBeUndefined()
    expect(suggest(' .text "lo|')).toBeUndefined()
  })
})
