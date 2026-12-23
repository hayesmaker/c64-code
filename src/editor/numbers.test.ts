import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { kickAssembler } from './asm-language'
import { numberAt, write } from './numbers'

/** The number at the `|`. */
const at = (marked: string) => {
  const pos = marked.indexOf('|')
  const state = EditorState.create({
    doc: marked.replace('|', ''),
    extensions: kickAssembler(),
  })
  return numberAt(state, pos)
}
const ways = (marked: string) => {
  const w = at(marked)?.written
  return w && [w.hex, w.decimal, w.binary]
}

describe('numbers', () => {
  it.each([
    [' lda #|10', ['$0a', '10', '%00001010']],
    [' lda #$ff|', ['$ff', '255', '%11111111']],
    [' sta $d|020,x', ['$d020', '53280', '%1101000000100000']],
    [' lda #%|101', ['$05', '5', '%101']],
    [' .byte 1,|0,2', ['$00', '0', '%00000000']],
    [' lda #$F|F', ['$FF', '255', '%11111111']],
    [' lda #$FF\n ldx #1|0', ['$0A', '10', '%00001010']],
    [' .dword $|12345', ['$12345', '74565', '%000000010010001101000101']],
  ])('writes the one in %j each way', (source, want) =>
    expect(ways(source)).toEqual(want),
  )

  it.each([
    ' lda #1.|5',
    ' lda #.|5',
    ' lda x|2',
    ' nop // 1|0',
    ' /* a\n 1|0 */',
    ' .text "1|0"',
    ' lda| #10',
    ' .const A = 9999999|9999',
  ])('finds none in %j', (source) => expect(at(source)).toBeUndefined())

  it('fills whole bytes', () => {
    expect(write(0x100, 'hex')).toBe('$0100')
    expect(write(0x100, 'binary')).toBe('%0000000100000000')
  })
})
