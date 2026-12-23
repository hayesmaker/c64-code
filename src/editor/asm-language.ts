import {
  HighlightStyle,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { CPUS, MNEMONICS } from '@/asm/opcodes'
import { opcodeHelp } from '@/asm/opcode-help'
import { DIRECTIVES } from '@/asm/parser'
import { BUILTINS, CONSTANTS } from '@/asm/library'
import type { StringStream } from '@codemirror/language'
import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete'
import { show, signature } from './help-tooltip'
import type { AsmSymbol, Definition } from '@/asm/types'

interface State {
  comment: boolean
}

function token(stream: StringStream, state: State): string | null {
  if (state.comment) {
    if (stream.skipTo('*/')) {
      stream.match('*/')
      state.comment = false
    } else stream.skipToEnd()
    return 'comment'
  }
  if (stream.eatSpace()) return null
  if (stream.match('//')) {
    stream.skipToEnd()
    return 'comment'
  }
  if (stream.match('/*')) {
    state.comment = true
    return 'comment'
  }
  if (
    stream.match(
      /^#(?:define|undef|if|elif|else|endif|importonce|importif|import)\b/,
    )
  )
    return 'keyword'
  if (stream.match(/^@?"(?:[^"\\]|\\.)*"?/) || stream.match(/^'.'/))
    return 'string'
  if (stream.match(/^(?:\$[0-9a-f]+|%[01]+|\d+(?:\.\d+)?)/i)) return 'number'
  if (stream.match(/^![a-z_]\w*:|^!:/i) || stream.match(/^![a-z_]*\w*[+-]+/i))
    return 'labelName'
  if (stream.match(/^\.[a-z]\w*/i))
    return DIRECTIVES.has(stream.current().slice(1)) ? 'keyword' : null
  if (stream.match(/^[a-z_]\w*:/i)) return 'labelName'
  if (stream.match(/^[a-z_]\w*/i)) {
    const word = stream.current()
    if (MNEMONICS.has(word.toLowerCase())) return 'operatorKeyword'
    return CONSTANTS.has(word) ? 'atom' : null
  }
  stream.next()
  return null
}

const language = StreamLanguage.define<State>({
  name: 'kickassembler',
  startState: () => ({ comment: false }),
  copyState: (s) => ({ ...s }),
  token,
  languageData: {
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
    closeBrackets: { brackets: ['(', '[', '{', '"'] },
  },
})

export const colours = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--code-comment)' },
  { tag: tags.keyword, color: 'var(--code-directive)' },
  { tag: tags.operatorKeyword, color: 'var(--code-mnemonic)' },
  { tag: tags.number, color: 'var(--code-number)' },
  { tag: tags.atom, color: 'var(--code-number)' },
  { tag: tags.string, color: 'var(--code-string)' },
  { tag: tags.labelName, color: 'var(--code-label)' },
])

const directives = [...DIRECTIVES].map((d) => ({
  label: `.${d}`,
  type: 'keyword',
}))
const names: Array<Completion> = [
  ...[...BUILTINS.keys()].map((label) => ({ label, type: 'function' })),
  ...[...CONSTANTS.keys()].map((label) => ({
    label,
    type: 'constant',
    boost: -20,
  })),
]

const instructions = [...CPUS._6502.keys()].map((label): Completion => {
  const help = opcodeHelp(label)
  return {
    label,
    type: 'keyword',
    detail: help?.does,
    boost: help?.undocumented ? -30 : 20,
  }
})
const upperCase = instructions.map((c) => ({
  ...c,
  label: c.label.toUpperCase(),
}))

const TYPES: Record<Definition['kind'], string> = {
  label: 'variable',
  const: 'constant',
  var: 'variable',
  function: 'function',
  macro: 'function',
  pseudocommand: 'function',
  struct: 'type',
  namespace: 'namespace',
  parameter: 'variable',
}

/** What the last good build knows about. */
export interface Known {
  symbols: Array<AsmSymbol>
  definitions: Array<Definition>
}

/** Names from the source: plain ones, and labels in scopes in full. */
function ownNames({ symbols, definitions }: Known): Array<Completion> {
  const out = new Map<string, Completion>()
  for (const d of definitions) {
    if (!d.name || out.has(d.name)) continue
    out.set(d.name, {
      label: d.name,
      type: TYPES[d.kind],
      detail: d.params?.length
        ? signature(d).slice(d.name.length).trim()
        : d.value === undefined
          ? ''
          : show(d.value),
      boost: 10,
    })
  }
  for (const s of symbols) {
    if (!s.name.includes('.') || s.name.includes('[')) continue
    out.set(s.name, { label: s.name, type: 'variable', detail: show(s.value) })
  }
  return [...out.values()]
}

/** Suggests instructions, directives and names, as fits the place. */
export function completions(known: () => Known) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos)
    const before = line.text.slice(0, context.pos - line.from)
    if (/\/\/|^[^"]*(?:"[^"]*"[^"]*)*"[^"]*$/.test(before)) return null
    const offer = (from: number, options: Array<Completion>, typed: RegExp) => {
      // Once a whole name is typed the list goes away, so that Enter starts
      // a new line rather than choosing what's already there.
      const whole = new Set(options.map((o) => o.label))
      if (!context.explicit && whole.has(before.slice(from - line.from)))
        return null
      return {
        from,
        options,
        validFor: (text: string) => typed.test(text) && !whole.has(text),
      }
    }
    const directive = context.matchBefore(/(?:^|\s)\.\w*/)
    if (directive)
      return offer(
        directive.from + directive.text.indexOf('.'),
        directives,
        /^\.\w*$/,
      )
    const word = context.matchBefore(/[A-Za-z_][\w.]*/)
    if (!word && !context.explicit) return null
    const from = word?.from ?? context.pos
    const first = /(?:^|[{};]|[A-Za-z_]\w*:|![\w]*:)\s*[:@]?$/.test(
      before.slice(0, from - line.from),
    )
    if (!context.explicit && (word?.text.length ?? 0) < 2) return null
    const { symbols, definitions } = known()
    const runs = (d: Definition) =>
      d.kind === 'macro' || d.kind === 'pseudocommand'
    if (first)
      return offer(
        from,
        [
          ...ownNames({ symbols: [], definitions: definitions.filter(runs) }),
          ...(/^[A-Z]/.test(word?.text ?? '') ? upperCase : instructions),
        ],
        /^\w*$/,
      )
    return offer(
      from,
      [
        ...ownNames({
          symbols,
          definitions: definitions.filter((d) => !runs(d)),
        }),
        ...names,
      ],
      /^[\w.]*$/,
    )
  }
}

export const kickAssembler = () =>
  new LanguageSupport(language, syntaxHighlighting(colours))
