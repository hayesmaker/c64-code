import { ensureSyntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { Command, EditorView } from '@codemirror/view'

export const BASES = ['hex', 'decimal', 'binary'] as const
export type Base = (typeof BASES)[number]

/** A whole number in the code. */
export interface NumberAt {
  from: number
  to: number
  value: number
  base: Base
  /** The same number written each way. */
  written: Record<Base, string>
}

const read = (text: string): { value: number; base: Base } | undefined => {
  if (/^\$[\da-f]+$/i.test(text))
    return { value: parseInt(text.slice(1), 16), base: 'hex' }
  if (/^%[01]+$/.test(text))
    return { value: parseInt(text.slice(1), 2), base: 'binary' }
  if (/^\d+$/.test(text)) return { value: parseInt(text, 10), base: 'decimal' }
  return undefined
}

/** `$0a`, `$d020`; `%00001010`: whole bytes, as they'd be in memory. */
export function write(value: number, base: Base, upperCase = false): string {
  if (base === 'decimal') return String(value)
  const digits = value.toString(base === 'hex' ? 16 : 2)
  const byte = base === 'hex' ? 2 : 8
  const padded = digits.padStart(Math.ceil(digits.length / byte) * byte, '0')
  return base === 'hex'
    ? `$${upperCase ? padded.toUpperCase() : padded}`
    : `%${padded}`
}

/** The number touching a position, not counting comments and strings. */
export function numberAt(
  state: EditorState,
  pos: number,
): NumberAt | undefined {
  const tree = ensureSyntaxTree(state, Math.min(pos + 1, state.doc.length), 100)
  if (!tree) return undefined
  for (const side of [1, -1] as const) {
    const { name, from, to } = tree.resolveInner(pos, side)
    if (name !== 'number') continue
    const text = state.sliceDoc(from, to)
    const found = read(text)
    // Not fractions, nor more than the assembler's 32 bits
    if (!found || found.value > 0xffffffff) continue
    if (from > 0 && state.sliceDoc(from - 1, from) === '.') continue
    const { value, base } = found
    const upperCase = usesCapitals(state, text)
    const written = {
      hex: write(value, 'hex', upperCase),
      decimal: write(value, 'decimal'),
      binary: write(value, 'binary'),
    }
    return { from, to, value, base, written: { ...written, [base]: text } }
  }
  return undefined
}

/** Hex digits as they're written here: `$FF` or `$ff`. */
function usesCapitals(state: EditorState, text: string): boolean {
  if (/^\$.*[a-f]/i.test(text)) return /[A-F]/.test(text)
  const all = state.doc.toString()
  return /\$\d*[A-F]/.test(all) && !/\$\d*[a-f]/.test(all)
}

export function writeAs(view: EditorView, number: NumberAt, base: Base) {
  const insert = number.written[base]
  view.dispatch({
    changes: { from: number.from, to: number.to, insert },
    selection: { anchor: number.from + insert.length },
    userEvent: 'input.number',
  })
  view.focus()
}

/** From hex to decimal, to binary, and round again. */
export const switchNumber: Command = (view) => {
  const number = numberAt(view.state, view.state.selection.main.head)
  if (number) {
    const next = BASES[(BASES.indexOf(number.base) + 1) % BASES.length]
    writeAs(view, number, next)
  }
  return true
}
