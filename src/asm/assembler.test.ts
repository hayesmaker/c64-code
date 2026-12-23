import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assemble } from './assembler'

const FIXTURES = join(import.meta.dirname, '__fixtures__')

function run(source: string, files: Record<string, string> = {}) {
  const all: Record<string, string> = { 'main.asm': source, ...files }
  return assemble({
    main: 'main.asm',
    readFile: (path) =>
      Object.hasOwn(all, path)
        ? new TextEncoder().encode(all[path])
        : undefined,
  })
}

const hex = (bytes: Uint8Array | null | undefined) =>
  Buffer.from(bytes ?? []).toString('hex')
/** The code alone, without the load address. */
const code = (source: string) => {
  const r = run(source)
  expect(r.diagnostics).toEqual([])
  return hex(r.prg?.subarray(2))
}
const messages = (source: string, files?: Record<string, string>) =>
  run(source, files).diagnostics.map((d) => `${d.line}:${d.col} ${d.message}`)

/**
 * Programs assembled by the real KickAssembler (npm run conformance --
 * --update writes the expected results).
 */
describe('matches KickAssembler', () => {
  const programs = readdirSync(FIXTURES).filter(
    (f) => f.endsWith('.asm') && !f.startsWith('_'),
  )
  it('has programs to check', () => expect(programs.length).toBeGreaterThan(20))

  it.each(programs)('%s', (main) => {
    const want = JSON.parse(
      readFileSync(join(FIXTURES, main.replace('.asm', '.json')), 'utf8'),
    ) as { error?: true; files?: Record<string, string> }
    const names = new Set(readdirSync(FIXTURES))
    const got = assemble({
      main,
      readFile: (path) =>
        names.has(path)
          ? new Uint8Array(readFileSync(join(FIXTURES, path)))
          : undefined,
    })
    if (want.error) {
      expect(got.ok).toBe(false)
      expect(got.prg).toBeNull()
      return
    }
    expect(got.diagnostics).toEqual([])
    const files: Record<string, Uint8Array | null> = Object.fromEntries(
      got.files.map((f) => [f.name, f.bytes]),
    )
    files[main.replace('.asm', '.prg')] ??= got.prg
    for (const [name, data] of Object.entries(want.files ?? {})) {
      const bytes = Buffer.from(data, 'base64')
      // A bare load address: KickAssembler's file for no code at all
      if (bytes.length > 2) expect(hex(files[name])).toBe(hex(bytes))
    }
  })
})

describe('mistakes', () => {
  it('reports every one, where it is', () => {
    expect(
      messages('*=$1000\n lda nothere\n nop\n sta #1\n jmp alsonot\n'),
    ).toEqual([
      "2:6 Can't find 'nothere'",
      "4:2 sta can't be used with a # value",
      "5:6 Can't find 'alsonot'",
    ])
  })

  it('carries on after a line it cannot read', () => {
    expect(messages(' lda #\n nop\n .nonsense 1\n lda )\n')).toEqual([
      '1:7 Expected a value here',
      "3:2 There is no directive '.nonsense'",
      "4:6 Expected a value but found ')'",
    ])
  })

  it('says how far a branch is over', () => {
    expect(messages(' bne far\n .fill 130, 0\nfar: rts\n')).toEqual([
      '1:6 This branch is 3 bytes too far (it reaches -128 to 127, this is 130): jmp has no limit',
    ])
  })

  it('says when a condition needs a label from further down', () => {
    expect(
      messages(
        '.if (b > 5) nop\na: nop\n.if (a > 5) nop\n.var c = b\n.for (;c<0;) nop\nb: rts\n',
      ),
    ).toEqual([
      "1:6 This depends on 'b', which is further down, but has to be known here: move it below that",
      '5:8 This depends on something further down, but has to be known here: move it below that',
    ])
    // One that isn't anywhere is just that.
    expect(messages('.if (b > 5) nop\n')).toEqual(["1:6 Can't find 'b'"])
  })

  it('says how to jump to the label before or after', () => {
    expect(messages('a: nop\n jmp a-\n jmp a+\n nop\n')).toEqual([
      "2:6 'a-' needs a ! in front: use !a- here, and !a: where the label is",
      "3:6 'a+' needs a ! in front: use !a+ here, and !a: where the label is",
    ])
    expect(messages('a: nop\n jmp !a-\n')).toEqual([
      "2:6 Can't find '!a-': for that, the label has to be written !a:",
    ])
  })

  it('names the file a mistake is in', () => {
    const r = run('#import "lib/a.asm"\n', { 'lib/a.asm': ' nop\n foo\n' })
    expect(r.diagnostics).toMatchObject([
      {
        file: 'lib/a.asm',
        line: 2,
        message:
          "'foo' is not an instruction or a pseudocommand (a label needs a colon)",
      },
    ])
  })

  it.each([
    [
      'a missing import',
      '#import "no.asm"\n',
      '1:1 Can\'t find the file "no.asm"',
    ],
    ['an open #if', '#if X\n nop\n', '1:1 This #if has no #endif'],
    ['a label defined twice', 'a: nop\na: nop\n', "2:1 'a' is already defined"],
    [
      'changing a constant',
      '.const a = 1\n.eval a = 2\n',
      "2:7 'a' is a const, so it can't be changed (use .var)",
    ],
    ['an open bracket', 'a: {\n nop\n', "1:4 This '{' has no matching '}'"],
    [
      'an open string',
      ' .text "abc\n',
      '1:8 This string is missing its closing quote',
    ],
  ])('explains %s', (_, source, message) => {
    expect(messages(source)).toContain(message)
  })
})

describe('never hangs or throws', () => {
  it('stops an endless loop', () => {
    expect(messages('.while (true) { .var x = 1 }\n')).toEqual([
      expect.stringContaining('endless loop'),
    ])
  }, 20_000)

  it('stops a macro that calls itself', () => {
    expect(messages('.macro A() { A() }\n A()\n')).toEqual([
      expect.stringContaining('calls itself too many times'),
    ])
  })

  it('stops files that import each other', () => {
    expect(
      messages('#import "b.asm"\n', { 'b.asm': '#import "main.asm"\n' }),
    ).toEqual([expect.stringContaining('imports itself')])
  })

  it('survives source cut off anywhere', () => {
    const source = readFileSync(join(FIXTURES, 'statements.asm'), 'utf8')
    for (let n = 0; n < source.length; n += 3)
      expect(() => run(source.slice(0, n))).not.toThrow()
  })
})

describe('results', () => {
  it('knows which line made which bytes', () => {
    const r = run('*=$1000\n nop\n lda #1\n .pseudopc $c000 {\n rts\n }\n')
    expect(r.lines).toEqual([
      { address: 0x1000, length: 1, file: 'main.asm', line: 2, opcode: 0xea },
      { address: 0x1001, length: 2, file: 'main.asm', line: 3, opcode: 0xa9 },
      { address: 0xc000, length: 1, file: 'main.asm', line: 5, opcode: 0x60 },
    ])
  })

  it('lists symbols with their scopes', () => {
    const r = run('*=$1000\n.const c = 5\nouter: { inner: nop }\n')
    expect(r.symbols).toEqual([
      { name: 'c', kind: 'const', value: 5 },
      { name: 'outer', kind: 'label', value: 0x1000 },
      { name: 'outer.inner', kind: 'label', value: 0x1000 },
    ])
  })

  it('puts .break at the next byte', () => {
    expect(run('*=$1000\n nop\n .break\n nop\n').breakpoints).toEqual([0x1001])
  })

  it('prints each line once, whatever the number of passes', () => {
    const r = run('*=$1000\n jmp a\n.print "a is " + toHexString(a)\na: rts\n')
    expect(r.output).toEqual(['a is 1003'])
    expect(r.passes).toBeGreaterThan(1)
  })

  it('picks the same random numbers every time', () => {
    const source = '.fill 8, random() * 256\n'
    expect(code(source)).toBe(code(source))
  })
})
