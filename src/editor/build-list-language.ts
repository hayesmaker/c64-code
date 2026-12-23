import {
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { IGNORED, IGNORED_WITH_VALUE } from '@/project/build-options'
import { colours } from './asm-language'
import type { StringStream } from '@codemirror/language'
import type {
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete'

/** What a word is: the first on a line is a source file. */
type Word = 'source' | 'folder' | 'name' | 'value' | 'other'

interface State {
  /** The word being read, if any. */
  word: Word | null
  quote: string | null
  first: boolean
  /** What the option before says this will be. */
  next: Word | null
}

const TAKES: Partial<Record<string, Word>> = {
  '-define': 'name',
  '-libdir': 'folder',
  '-odir': 'folder',
  ...Object.fromEntries(IGNORED_WITH_VALUE.map((o) => [o, 'value'])),
}
const ALONE = ['-symbolfile', ...IGNORED]

const STYLES: Record<Word, string | null> = {
  source: 'labelName',
  folder: 'string',
  name: 'atom',
  value: 'string',
  other: null,
}

const start = (): State => ({
  word: null,
  quote: null,
  first: true,
  next: null,
})

/** One coloured piece of a line, by the rules of parseBuildList. */
export function token(stream: StringStream, state: State): string | null {
  if (stream.sol()) Object.assign(state, start())
  if (!state.quote && stream.eatSpace()) {
    state.word = null
    return null
  }
  if (!state.word) {
    if (stream.match(/^(?:\/\/|#)/)) {
      stream.skipToEnd()
      return 'comment'
    }
    if (state.first) state.word = 'source'
    else if (state.next) state.word = state.next
    else if (stream.match(/^-[^\s"']*/)) {
      const option = stream.current().toLowerCase()
      state.next = TAKES[option] ?? null
      state.word = 'other'
      return state.next || ALONE.includes(option) ? 'keyword' : null
    } else if (stream.match(/^:[^=\s]+/)) {
      state.word = 'value'
      return 'atom'
    } else state.word = 'other'
    state.first = false
    state.next = null
  }
  const quote = stream.match(/^["']/)
  if (quote) {
    const mark = stream.current()
    if (!state.quote) state.quote = mark
    else if (state.quote === mark) state.quote = null
  } else if (state.word === 'source' && stream.match(/^[*?]+/)) return 'number'
  else if (!stream.match(state.quote ? /^[^"'*?]+/ : /^[^\s"'*?]+/))
    stream.next()
  return STYLES[state.word]
}

const language = StreamLanguage.define<State>({
  name: 'buildlist',
  startState: start,
  copyState: (s) => ({ ...s }),
  token,
  languageData: {
    commentTokens: { line: '//' },
    closeBrackets: { brackets: ['"'] },
  },
})

const OPTIONS = [
  { label: '-odir', detail: 'FOLDER: where what it makes goes' },
  { label: '-libdir', detail: 'FOLDER: look for imported files here too' },
  { label: '-define', detail: 'NAME: for #if NAME' },
  { label: '-symbolfile', detail: 'also make a .sym file of its labels' },
].map((o) => ({ ...o, type: 'keyword' }))

/** Suggests options, after a line's source file. */
export function buildListCompletions(
  context: CompletionContext,
): CompletionResult | null {
  const typed = context.matchBefore(/\s-\w*/)
  if (!typed) return null
  const line = context.state.doc.lineAt(context.pos)
  const before = line.text.slice(0, typed.from - line.from)
  if (!before.trim() || /(?:^|\s)(?:\/\/|#)/.test(before)) return null
  const word = typed.text.slice(1)
  // Whole already: Enter should start a new line.
  if (!context.explicit && OPTIONS.some((o) => o.label === word)) return null
  return {
    from: typed.from + 1,
    options: OPTIONS,
    validFor: (text) =>
      /^-\w*$/.test(text) && !OPTIONS.some((o) => o.label === text),
  }
}

export const buildList = () =>
  new LanguageSupport(language, syntaxHighlighting(colours))
