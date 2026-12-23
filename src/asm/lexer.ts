import { AsmError } from './types'
import type { Diagnostic, Pos } from './types'

export type TokenType =
  | 'num'
  | 'str'
  | 'char'
  | 'id'
  /** A reference to a multi label: `!loop-`, `!+`. */
  | 'mref'
  /** A multi label being defined: `!loop:`, `!:`. */
  | 'mdef'
  | 'op'
  /** A file brought in by #import: `value` is its path. */
  | 'import'
  | 'eof'

export interface Token extends Pos {
  type: TokenType
  /** Text of ids and operators, contents of strings. */
  value: string
  num: number
  /** First on its line. */
  nl: boolean
  /** Whitespace (or a line break) comes before it. */
  ws: boolean
}

export interface PreprocessorHost {
  defines: Set<string>
  /** Files that asked (#importonce) not to be read again. */
  once: Set<string>
  /** Path of an imported file, or undefined to skip it. */
  resolve: (name: string, from: string, pos: Pos) => string | undefined
  report: (d: Diagnostic) => void
}

const OPERATORS =
  /(?:<<|>>|<=|>=|==|!=|&&|\|\||\+\+|--|\+=|-=|\*=|\/=|[-+*/<>=!&|^~(){}[\],.:;?#@])/y
const NUMBER = /\$([0-9a-fA-F]+)|%([01]+)|(\d+(?:\.\d+)?|\.\d+)/y
const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y
const MULTI_DEF = /!([A-Za-z_][A-Za-z0-9_]*)?:/y
const MULTI_REF = /!([A-Za-z_][A-Za-z0-9_]*)?(\++|-+)/y
const DIRECTIVE =
  /^[ \t]*#(define|undef|if|elif|else|endif|importonce|importif|import)\b(.*)$/

const ESCAPES: Record<string, string> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  '\\': '\\',
  '"': '"',
}

/** Run the preprocessor over a source file and split what is left into tokens. */
export function tokenize(
  file: string,
  source: string,
  host: PreprocessorHost,
): Array<Token> {
  const out: Array<Token> = []
  const lines = source.split(/\r\n|\r|\n/)
  /** Open #if blocks: is this branch live, was any branch taken, outer live. */
  const ifs: Array<{
    live: boolean
    taken: boolean
    outer: boolean
    pos: Pos
  }> = []
  let inComment = false
  let live = true

  lines.forEach((text, index) => {
    const line = index + 1
    const at = (from: number, to: number): Pos => ({
      file,
      line,
      col: from + 1,
      endCol: Math.max(to, from + 1) + 1,
    })
    if (!inComment) {
      const m = DIRECTIVE.exec(text)
      if (m) {
        const pos = at(text.indexOf('#'), text.trimEnd().length)
        try {
          directive(m[1], stripComment(m[2]).trim(), pos)
        } catch (e) {
          if (!(e instanceof AsmError)) throw e
          host.report({
            severity: 'error',
            message: e.message,
            ...pos,
            ...(e.missing && { missing: e.missing }),
          })
        }
        return
      }
    }
    if (!live) return
    let i = 0
    let first = true
    let ws = true
    const push = (type: TokenType, value: string, end: number, num = 0) => {
      out.push({ type, value, num, nl: first, ws, ...at(i, end) })
      first = false
      ws = false
      i = end
    }
    while (i < text.length) {
      if (inComment) {
        const end = text.indexOf('*/', i)
        if (end < 0) return
        inComment = false
        ws = true
        i = end + 2
        continue
      }
      const ch = text[i]
      if (ch === ' ' || ch === '\t' || ch === '\u00a0') {
        i++
        ws = true
        continue
      }
      if (ch === '/' && text[i + 1] === '/') return
      if (ch === '/' && text[i + 1] === '*') {
        inComment = true
        i += 2
        continue
      }
      if (ch === '"' || (ch === '@' && text[i + 1] === '"')) {
        const { value, end } = readString(text, i, ch === '@')
        if (end < 0) {
          host.report({
            severity: 'error',
            message: 'This string is missing its closing quote',
            ...at(i, text.length),
          })
          return
        }
        push('str', value, end)
        continue
      }
      if (ch === "'" && text[i + 2] === "'") {
        push('char', text[i + 1], i + 3)
        continue
      }
      let m = match(NUMBER, text, i)
      // `list.0` never happens, but `*.5` might: a digit must follow the dot.
      if (m) {
        const value = m[1]
          ? parseInt(m[1], 16)
          : m[2]
            ? parseInt(m[2], 2)
            : parseFloat(m[3] ?? '')
        push('num', whole(m), i + whole(m).length, value)
        continue
      }
      m = match(IDENT, text, i)
      if (m) {
        push('id', whole(m), i + whole(m).length)
        continue
      }
      if (ch === '!') {
        m = match(MULTI_DEF, text, i)
        if (m) {
          push('mdef', m[1] ?? '', i + whole(m).length)
          continue
        }
        m = match(MULTI_REF, text, i)
        if (m) {
          const signs = m[2] ?? ''
          const steps = signs[0] === '+' ? signs.length : -signs.length
          push('mref', m[1] ?? '', i + whole(m).length, steps)
          continue
        }
      }
      m = match(OPERATORS, text, i)
      if (m) {
        push('op', whole(m), i + whole(m).length)
        continue
      }
      host.report({
        severity: 'error',
        message: `Unexpected character '${ch}'`,
        ...at(i, i + 1),
      })
      i++
    }
  })

  for (const open of ifs) {
    host.report({
      severity: 'error',
      message: 'This #if has no #endif',
      ...open.pos,
    })
  }
  const last = lines.length
  out.push({
    type: 'eof',
    value: '',
    num: 0,
    nl: true,
    ws: true,
    file,
    line: last,
    col: lines[last - 1].length + 1,
    endCol: lines[last - 1].length + 2,
  })
  return out

  function directive(name: string, rest: string, pos: Pos) {
    switch (name) {
      case 'if': {
        const on = live && condition(rest, host.defines)
        ifs.push({ live: on, taken: on, outer: live, pos })
        live = on
        return
      }
      case 'elif':
      case 'else': {
        const open = ifs.at(-1)
        if (!open) throw new AsmError(`#${name} without an #if`)
        const on =
          open.outer &&
          !open.taken &&
          (name === 'else' || condition(rest, host.defines))
        open.live = on
        open.taken ||= on
        live = on
        return
      }
      case 'endif': {
        const open = ifs.pop()
        if (!open) throw new AsmError('#endif without an #if')
        live = open.outer
        return
      }
    }
    if (!live) return
    switch (name) {
      case 'define':
        host.defines.add(rest)
        return
      case 'undef':
        host.defines.delete(rest)
        return
      case 'importonce':
        host.once.add(file)
        return
      default: {
        const m = /^(.*?)"([^"]*)"$/.exec(rest)
        if (!m) throw new AsmError(`#${name} needs a file name in quotes`)
        if (name === 'importif' && !condition(m[1], host.defines)) return
        const path = host.resolve(m[2], file, pos)
        if (path !== undefined)
          out.push({
            type: 'import',
            value: path,
            num: 0,
            nl: true,
            ws: true,
            ...pos,
          })
      }
    }
  }
}

/** A match at one place; groups that took no part are undefined. */
function match(
  re: RegExp,
  text: string,
  at: number,
): Array<string | undefined> | null {
  re.lastIndex = at
  return re.exec(text)
}

const whole = (m: Array<string | undefined>) => m[0] ?? ''

function stripComment(text: string): string {
  const quoted = /^([^"]*"[^"]*")/.exec(text)
  const from = quoted && !quoted[1].includes('//') ? quoted[1].length : 0
  const at = text.indexOf('//', from)
  return (at < 0 ? text : text.slice(0, at)).replace(/\/\*.*?\*\//g, ' ')
}

/** Read a string starting at `i`; `end` is -1 if it never closes. */
function readString(text: string, i: number, escapes: boolean) {
  let value = ''
  let at = i + (escapes ? 2 : 1)
  while (at < text.length) {
    const ch = text[at]
    if (ch === '"') return { value, end: at + 1 }
    if (escapes && ch === '\\') {
      const next = text[at + 1] ?? ''
      const hex = /^\$([0-9a-fA-F]{2})/.exec(text.slice(at + 1, at + 4))
      if (hex) {
        value += RAW_BYTE(parseInt(hex[1], 16))
        at += 4
        continue
      }
      value += ESCAPES[next] ?? next
      at += 2
      continue
    }
    value += ch
    at++
  }
  return { value, end: -1 }
}

/**
 * Characters for `\$ff` escapes: a private-use code that every encoding
 * passes through as that exact byte.
 */
export const RAW_BYTE_BASE = 0xe000
const RAW_BYTE = (n: number) => String.fromCharCode(RAW_BYTE_BASE + n)

/** Evaluate an #if expression: symbols with ! && || == != and brackets. */
export function condition(text: string, defines: ReadonlySet<string>): boolean {
  const tokens = text.match(/[A-Za-z_]\w*|&&|\|\||==|!=|!|\(|\)|\S/g) ?? []
  let i = 0
  const primary = (): boolean => {
    const t = tokens.at(i++)
    if (t === '!') return !primary()
    if (t === '(') {
      const v = or()
      if (tokens[i++] !== ')') throw new AsmError("Missing ')' in #if")
      return v
    }
    if (i > tokens.length || !t || !/^[A-Za-z_]/.test(t))
      throw new AsmError('This condition is not complete')
    return t === 'true' || defines.has(t)
  }
  const equal = (): boolean => {
    let v = primary()
    while (tokens[i] === '==' || tokens[i] === '!=') {
      const same = tokens[i++] === '=='
      const r = primary()
      v = same ? v === r : v !== r
    }
    return v
  }
  const and = (): boolean => {
    let v = equal()
    while (tokens[i] === '&&') {
      i++
      const r = equal()
      v = v && r
    }
    return v
  }
  const or = (): boolean => {
    let v = and()
    while (tokens[i] === '||') {
      i++
      const r = and()
      v = v || r
    }
    return v
  }
  const v = or()
  if (i < tokens.length) throw new AsmError(`Unexpected '${tokens[i]}' in #if`)
  return v
}
