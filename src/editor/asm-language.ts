import {
  HighlightStyle,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { MNEMONICS } from '@/asm/opcodes'
import { DIRECTIVES } from '@/asm/parser'
import { BUILTINS, CONSTANTS } from '@/asm/library'
import type { StringStream } from '@codemirror/language'
import type {
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete'
import type { AsmSymbol } from '@/asm/types'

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

const colours = HighlightStyle.define([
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
const names = [
  ...[...BUILTINS.keys()].map((label) => ({ label, type: 'function' })),
  ...[...CONSTANTS.keys()].map((label) => ({
    label,
    type: 'constant',
    boost: -20,
  })),
]

const hex = (n: number) => `$${n.toString(16).padStart(n > 0xff ? 4 : 2, '0')}`

/** Suggests directives, and the names the last good build knows about. */
export function completions(symbols: () => Array<AsmSymbol>) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos)
    if (/\/\//.test(line.text.slice(0, context.pos - line.from))) return null
    const directive = context.matchBefore(/(?:^|\s)\.\w*/)
    if (directive) {
      const from = directive.from + directive.text.indexOf('.')
      return { from, options: directives, validFor: /^\.\w*$/ }
    }
    const word = context.matchBefore(/[A-Za-z_][\w.]*/)
    if (!word || (!context.explicit && word.text.length < 2)) return null
    // `.byte` typed after a space is a directive, not the end of a name
    const own = symbols()
      .filter((s) => !s.name.includes('['))
      .map((s) => ({
        label: s.name,
        type: s.kind === 'label' ? 'variable' : 'constant',
        detail: Number.isInteger(s.value) && s.value >= 0 ? hex(s.value) : '',
        boost: 10,
      }))
    return {
      from: word.from,
      options: [...own, ...names],
      validFor: /^[\w.]*$/,
    }
  }
}

export const kickAssembler = () =>
  new LanguageSupport(language, syntaxHighlighting(colours))
