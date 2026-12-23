import { AsmError } from './types'
import { MNEMONICS } from './opcodes'
import type { Diagnostic, Pos } from './types'
import type { Token } from './lexer'
import type { ArgMode, Expr, LabelDef, Operand, Param, Stmt } from './ast'

type OmitEach<T> = T extends unknown ? Omit<T, 'pos' | 'id'> : never
type StmtBody = OmitEach<Stmt>

export interface ParserHost {
  report: (d: Diagnostic) => void
  /** Statements of a file brought in with #import. */
  importFile: (path: string) => Array<Stmt>
}

/** Every directive, without its dot. */
export const DIRECTIVES: ReadonlySet<string> = new Set(
  (
    'align assert asserterror break by byte const cpu define disk dw dword ' +
    'encoding enum error errorif eval file filemodify filenamespace fill ' +
    'fillword for function if import importonce label lohifill macro memblock ' +
    'modify namespace pc plugin print printnow pseudocommand pseudopc return ' +
    'segment segmentdef segmentout struct te text var watch while wo word zp'
  ).split(' '),
)

const BINARY: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '|': 3,
  '^': 4,
  '&': 5,
  '==': 6,
  '!=': 6,
  '<': 7,
  '>': 7,
  '<=': 7,
  '>=': 7,
  '<<': 8,
  '>>': 8,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
}

const ASSIGN = new Set(['=', '+=', '-=', '*=', '/='])

let nextId = 1

/** Parse one file's tokens. Errors are reported and the parser carries on at the next line. */
export function parse(tokens: Array<Token>, host: ParserHost): Array<Stmt> {
  let i = 0
  /** Inside brackets an expression may run over several lines. */
  let depth = 0
  /** Reading what an instruction works on, where `label-` is an easy slip. */
  let inOperand = false

  const peek = (ahead = 0): Token =>
    tokens[Math.min(i + ahead, tokens.length - 1)]
  const next = (): Token => tokens[i < tokens.length - 1 ? i++ : i]
  const is = (value: string, ahead = 0) => {
    const t = peek(ahead)
    return t.type === 'op' && t.value === value
  }
  const isWord = (value: string, ahead = 0) => {
    const t = peek(ahead)
    return t.type === 'id' && t.value === value
  }
  const accept = (value: string) => (is(value) ? next() : undefined)
  const describe = (t: Token) =>
    t.type === 'eof'
      ? 'the end of the file'
      : t.type === 'str'
        ? `"${t.value}"`
        : t.type === 'mdef'
          ? `!${t.value}:`
          : t.type === 'mref'
            ? `!${t.value}`
            : `'${t.value}'`
  const expect = (value: string): Token => {
    if (!is(value))
      throw new AsmError(
        `Expected '${value}' but found ${describe(peek())}`,
        errorPos(),
      )
    return next()
  }
  /** Point at the next token, or just after the last one if that's on a new line. */
  const errorPos = (): Pos => {
    const t = peek()
    if (i === 0 || (!t.nl && t.type !== 'eof')) return t
    const p = tokens[i - 1]
    return { file: p.file, line: p.line, col: p.endCol, endCol: p.endCol + 1 }
  }
  const ident = (what = 'a name'): string => {
    if (peek().type !== 'id')
      throw new AsmError(
        `Expected ${what} but found ${describe(peek())}`,
        errorPos(),
      )
    return next().value
  }
  const span = (from: Pos): Pos => {
    const last = tokens[Math.max(0, i - 1)]
    return {
      file: from.file,
      line: from.line,
      col: from.col,
      endCol: last.line === from.line ? last.endCol : from.endCol,
    }
  }
  const bracketed = <T>(open: string, close: string, body: () => T): T => {
    expect(open)
    depth++
    try {
      const v = body()
      expect(close)
      return v
    } finally {
      depth--
    }
  }

  // --- Expressions ---------------------------------------------------------

  /** Whether the expression can carry on with the next token. */
  const continues = () => depth > 0 || !peek().nl

  const expression = (): Expr => {
    const start = peek()
    const left = binary(0)
    if (!continues()) return left
    if (is('?')) {
      next()
      const yes = expression()
      if (!continues()) throw new AsmError("Expected ':' here", errorPos())
      expect(':')
      const no = expression()
      return { k: 'ternary', test: left, yes, no, pos: span(start) }
    }
    const t = peek()
    if (t.type === 'op' && ASSIGN.has(t.value)) {
      next()
      const value = expression()
      return { k: 'assign', op: t.value, target: left, value, pos: span(start) }
    }
    return left
  }

  const binary = (min: number): Expr => {
    const start = peek()
    let left = unary()
    while (continues()) {
      const t = peek()
      const level = t.type === 'op' ? BINARY[t.value] : undefined
      if (level === undefined || level <= min) break
      next()
      if (
        inOperand &&
        left.k === 'id' &&
        !t.ws &&
        (t.value === '+' || t.value === '-')
      ) {
        const after = peek()
        const nothing =
          !continues() || after.type === 'eof' || is(')') || is(',') || is('}')
        if (nothing)
          throw new AsmError(
            `'${left.name}${t.value}' needs a ! in front: use !${left.name}${t.value} here, and !${left.name}: where the label is`,
            span(start),
          )
      }
      const right = binary(level)
      left = { k: 'binary', op: t.value, left, right, pos: span(start) }
    }
    return left
  }

  const unary = (): Expr => {
    const t = peek()
    if (t.type === 'op') {
      if (t.value === '<' || t.value === '>') {
        // The low / high byte of everything after it: <label+1 is <(label+1)
        // and >a&$ff is >(a&$ff), as KickAssembler reads them.
        next()
        const arg = binary(BINARY['&&'])
        return { k: 'unary', op: t.value, arg, pos: span(t) }
      }
      if (
        t.value === '-' ||
        t.value === '+' ||
        t.value === '~' ||
        t.value === '!'
      ) {
        next()
        return { k: 'unary', op: t.value, arg: unary(), pos: span(t) }
      }
      if (t.value === '++' || t.value === '--') {
        next()
        const target = unary()
        const pos = span(t)
        return {
          k: 'assign',
          op: t.value === '++' ? '+=' : '-=',
          target,
          value: { k: 'num', value: 1, pos },
          pos,
        }
      }
    }
    return postfix(primary())
  }

  const callArgs = (): Array<Expr> =>
    bracketed('(', ')', () => {
      const args: Array<Expr> = []
      while (!is(')')) {
        args.push(expression())
        if (!accept(',')) break
      }
      return args
    })

  const primary = (): Expr => {
    const t = peek()
    // Only brackets carry on below: `lda #` or `1 +` must not take the next
    // line's first word.
    if (t.nl && depth === 0 && i > 0)
      throw new AsmError('Expected a value here', errorPos())
    switch (t.type) {
      case 'num':
        next()
        return { k: 'num', value: t.num, pos: t }
      case 'str':
        next()
        return { k: 'str', value: t.value, pos: t }
      case 'char':
        next()
        return { k: 'char', value: t.value, pos: t }
      case 'mref':
        next()
        return { k: 'multi', name: t.value, steps: t.num, pos: t }
      case 'id':
        return named(t, false)
      case 'op':
        if (t.value === '@') {
          next()
          return named(t, true)
        }
        if (t.value === '*') {
          next()
          return { k: 'pc', pos: t }
        }
        if (t.value === '(') return bracketed('(', ')', expression)
        if (t.value === '[') {
          const items = bracketed('[', ']', () => {
            const list = [expression()]
            while (accept(',')) list.push(expression())
            return list
          })
          return items.length === 1
            ? items[0]
            : { k: 'pattern', items, pos: span(t) }
        }
    }
    throw new AsmError(`Expected a value but found ${describe(t)}`, errorPos())
  }

  const named = (start: Pos, root: boolean): Expr => {
    const at = peek()
    const name = ident()
    if (is('(') && !peek().nl) {
      const args = callArgs()
      return { k: 'call', name, at, root, args, pos: span(start) }
    }
    return { k: 'id', name, at, root, pos: span(start) }
  }

  const postfix = (from: Expr): Expr => {
    let e = from
    for (;;) {
      const t = peek()
      if (t.type !== 'op') return e
      if (t.value === '.' && peek(1).type === 'id' && !peek(1).ws) {
        // `.eval x=1 .eval y=2`: a new directive, not a field
        const method = is('(', 2) && !peek(2).ws
        if (t.ws && (DIRECTIVES.has(peek(1).value) || !method)) return e
        next()
        const at = peek()
        const name = ident()
        if (is('(') && !peek().nl) {
          const args = callArgs()
          e = {
            k: 'call',
            name,
            at,
            root: false,
            object: e,
            args,
            pos: span(from.pos),
          }
        } else {
          e = { k: 'field', object: e, name, at, pos: span(from.pos) }
        }
        continue
      }
      if (t.value === '[' && !t.ws) {
        const index = bracketed('[', ']', expression)
        e = { k: 'index', object: e, index, pos: span(from.pos) }
        continue
      }
      if ((t.value === '++' || t.value === '--') && continues()) {
        next()
        return {
          k: 'step',
          target: e,
          by: t.value === '++' ? 1 : -1,
          pos: span(from.pos),
        }
      }
      return e
    }
  }

  // --- Instruction arguments ----------------------------------------------

  const noArgument = () => {
    const t = peek()
    return (
      t.nl ||
      t.type === 'eof' ||
      is(';') ||
      is('}') ||
      is(':') ||
      isWord('else')
    )
  }

  const register = (name: string) => {
    if (!is(',') || peek(1).nl) return false
    const t = peek(1)
    if (t.type !== 'id' || t.value.toLowerCase() !== name) return false
    next()
    next()
    return true
  }

  const operand = (labels: boolean): Operand => {
    if (noArgument()) return { mode: 'none' }
    let label: Operand['label']
    if (labels) {
      const t = peek()
      if (t.type === 'id' && is(':', 1) && !peek(1).nl) {
        next()
        next()
        label = { name: t.value, multi: false, pos: t }
      } else if (t.type === 'mdef') {
        next()
        label = { name: t.value, multi: true, pos: t }
      }
    }
    if (accept('#')) return { mode: 'imm', expr: expression(), label }
    if (is('(')) {
      const indirect = tryIndirect()
      if (indirect) return { ...indirect, label }
    }
    const expr = expression()
    let mode: ArgMode = 'abs'
    if (register('x')) mode = 'abx'
    else if (register('y')) mode = 'aby'
    else if (labels && is(',') && !peek().nl) {
      next()
      return { mode, expr, second: expression(), label }
    }
    return { mode, expr, label }
  }

  /** `(zp,x)`, `(zp),y` or `(addr)`; undefined if the brackets are just sums. */
  const tryIndirect = (): Operand | undefined => {
    const start = i
    const back = () => {
      i = start
      return undefined
    }
    next()
    depth++
    let expr: Expr
    try {
      expr = expression()
      if (register('x')) {
        if (!accept(')')) return back()
        return { mode: 'izx', expr }
      }
      if (!accept(')')) return back()
    } catch {
      return back()
    } finally {
      depth--
    }
    if (register('y')) return { mode: 'izy', expr }
    return noArgument() ? { mode: 'ind', expr } : back()
  }

  // --- Statements ----------------------------------------------------------

  const stmt = (pos: Pos, body: StmtBody): Stmt => ({
    ...body,
    pos,
    id: nextId++,
  })

  const block = (): Array<Stmt> => {
    const open = expect('{')
    const outer = depth
    depth = 0
    const body = statements('}')
    depth = outer
    if (!accept('}')) throw new AsmError("This '{' has no matching '}'", open)
    return body
  }

  const statements = (close?: string): Array<Stmt> => {
    const out: Array<Stmt> = []
    for (;;) {
      while (accept(';'));
      const t = peek()
      if (t.type === 'eof') return out
      if (close && is(close)) return out
      const before = i
      try {
        out.push(statement())
        const after = peek()
        if (
          !after.nl &&
          after.type !== 'eof' &&
          !is(';') &&
          !is('}') &&
          !(is('.') && after.ws) &&
          tokens[i - 1].value !== '}' &&
          out.at(-1)?.k !== 'label'
        )
          throw new AsmError(`Unexpected ${describe(after)}`, after)
      } catch (e) {
        if (!(e instanceof AsmError)) throw e
        host.report({
          severity: 'error',
          message: e.message,
          ...position(e.pos ?? t),
        })
        depth = 0
        if (i === before) next()
        while (peek().type !== 'eof' && !peek().nl && !is(';') && !is('}'))
          next()
      }
    }
  }

  const statement = (): Stmt => {
    const t = peek()
    if (t.type === 'import') {
      next()
      return stmt(t, {
        k: 'file',
        path: t.value,
        body: host.importFile(t.value),
      })
    }
    if (t.type === 'mdef') {
      next()
      return labelled(t, {
        name: t.value,
        at: t,
        root: false,
        multi: true,
      })
    }
    if (is('{')) return stmt(t, { k: 'block', body: block() })
    if (is('*') || is('*=')) {
      if (is('*')) next()
      return origin(t)
    }
    if (is('.')) {
      next()
      return directive(t)
    }
    let root = false
    let forced = false
    if (is(':')) {
      next()
      forced = true
    }
    if (is('@')) {
      next()
      root = true
    }
    if (peek().type !== 'id')
      throw new AsmError(`Unexpected ${describe(peek())}`, peek())
    const at = next()
    const name = at.value
    if (!forced && is(':') && !peek().nl) {
      next()
      return labelled(t, { name, at, root, multi: false })
    }
    if (is('(') && !peek().ws) {
      const args = callArgs()
      return stmt(span(t), { k: 'macro', name, at, root, args })
    }
    if (!forced && !root && MNEMONICS.has(name.toLowerCase())) {
      let ext = ''
      if (is('.') && !peek().ws && peek(1).type === 'id') {
        next()
        ext = ident().toLowerCase()
      }
      inOperand = true
      let arg: Operand
      try {
        arg = operand(true)
      } finally {
        inOperand = false
      }
      if (peek().nl || !is(':')) {
        return stmt(span(t), { k: 'instr', name: name.toLowerCase(), ext, arg })
      }
      // `adc #1 : $20`: a pseudocommand that shares a mnemonic's name
      return stmt(span(t), {
        k: 'pseudo',
        name,
        at,
        root,
        args: restOfArguments([arg]),
      })
    }
    const args =
      peek().nl || (noArgument() && !is(':'))
        ? []
        : restOfArguments([operand(false)])
    return stmt(span(t), { k: 'pseudo', name, at, root, args })
  }

  const restOfArguments = (args: Array<Operand>): Array<Operand> => {
    while (is(':') && !peek().nl) {
      next()
      args.push(operand(false))
    }
    return args
  }

  /** A label, with the block, loop or macro call whose labels it gives access to. */
  const labelled = (pos: Pos, label: LabelDef): Stmt => {
    const scoped =
      is('{') ||
      (is('.') &&
        (isWord('for', 1) || isWord('while', 1) || isWord('if', 1))) ||
      (is('.') && isWord('lohifill', 1)) ||
      isCall()
    return stmt(span(pos), {
      k: 'label',
      label,
      body: scoped && !label.multi ? statement() : undefined,
    })
  }

  const isCall = () => {
    const from = is(':') ? 1 : 0
    const t = peek(from)
    if (t.type !== 'id' || is(':', from + 1)) return false
    if (is('(', from + 1) && !peek(from + 1).ws) return true
    return from === 1 || !MNEMONICS.has(t.value.toLowerCase())
  }

  const origin = (pos: Pos): Stmt => {
    // `*=` arrives as one token, the same as in `x *= 2`
    if (!accept('*=')) expect('=')
    const start = expression()
    let name: Expr | undefined
    let virtual = false
    if (!peek().nl && peek().type === 'str') name = expression()
    if (!peek().nl && isWord('virtual')) {
      next()
      virtual = true
    }
    return stmt(span(pos), { k: 'org', start, name, virtual })
  }

  const list = (): Array<Expr> => {
    const values = [expression()]
    while (is(',') && !peek().nl) {
      next()
      values.push(expression())
    }
    return values
  }

  const names = (open: string, close: string): Array<Token> =>
    bracketed(open, close, () => {
      const out: Array<Token> = []
      while (!is(close)) {
        out.push(peek())
        ident()
        if (!accept(',')) break
      }
      return out
    })

  const params = (): Array<Param> =>
    bracketed('[', ']', () => {
      const out: Array<Param> = []
      while (!is(']')) {
        const pos = peek()
        const name = ident('a parameter name')
        const value = accept('=') ? binaryOrTernary() : undefined
        out.push({ name, value, pos: span(pos) })
        if (!accept(',')) break
      }
      return out
    })

  const binaryOrTernary = expression

  const rootName = () => {
    const root = !!accept('@')
    const at = peek()
    return { root, at, name: ident() }
  }

  /** The statement a .if or loop controls: a block, or whatever comes next. */
  const controlled = (what: string): Stmt => {
    if (peek().type === 'eof' || is('}'))
      throw new AsmError(`This ${what} has nothing to run`, errorPos())
    return statement()
  }

  const directive = (dot: Token): Stmt => {
    if (peek().type !== 'id' || peek().ws)
      throw new AsmError("Expected a directive after '.'", dot)
    const name = next().value
    const make = (body: StmtBody) => stmt(span(dot), body)
    switch (name) {
      case 'pc':
        return origin(dot)
      case 'by':
      case 'byte':
        return make({ k: 'data', size: 1, values: list() })
      case 'wo':
      case 'word':
        return make({ k: 'data', size: 2, values: list() })
      case 'dw':
      case 'dword':
        return make({ k: 'data', size: 4, values: list() })
      case 'te':
      case 'text':
        return make({ k: 'text', value: expression() })
      case 'fill':
      case 'fillword':
      case 'lohifill': {
        const count = expression()
        expect(',')
        const value = expression()
        return make({ k: 'fill', what: name, count, value })
      }
      case 'var':
      case 'const':
      case 'label': {
        const { root, at, name: id } = rootName()
        // `.var x` alone starts out as null
        const value: Expr =
          name === 'var' && !is('=')
            ? { k: 'id', name: 'null', at, root: false, pos: at }
            : (expect('='), expression())
        const body =
          name === 'label' && is('{') && !peek().nl ? statement() : undefined
        return make({
          k: 'symbol',
          what: name,
          name: id,
          at,
          root,
          value,
          body,
        })
      }
      case 'eval':
        return make({ k: 'eval', value: expression() })
      case 'enum': {
        const items = bracketed('{', '}', () => {
          const out: Array<{ name: string; value?: Expr; pos: Pos }> = []
          while (!is('}')) {
            const pos = peek()
            const id = ident()
            out.push({ name: id, value: accept('=') && expression(), pos })
            if (!accept(',')) break
          }
          return out
        })
        return make({ k: 'enum', items })
      }
      case 'struct':
        return make({
          k: 'struct',
          at: peek(),
          name: ident(),
          fields: names('{', '}').map((t) => t.value),
        })
      case 'if': {
        const test = bracketed('(', ')', expression)
        const yes = controlled('.if')
        const at = i
        while (accept(';'));
        if (isWord('else')) {
          next()
          return make({ k: 'if', test, yes, no: controlled('else') })
        }
        i = at
        return make({ k: 'if', test, yes })
      }
      case 'for': {
        const head = bracketed('(', ')', () => {
          const init: Array<Stmt> = []
          while (!is(';')) {
            const at = peek()
            if (isWord('var') || isWord('const')) next()
            if (peek(1).type === 'op' && peek(1).value === '=') {
              const nameAt = peek()
              const id = ident()
              next()
              init.push(
                stmt(span(at), {
                  k: 'symbol',
                  what: 'var',
                  name: id,
                  at: nameAt,
                  root: false,
                  value: expression(),
                }),
              )
            } else if (tokens[i - 1].value === 'var') {
              const pos = peek()
              init.push(
                stmt(span(at), {
                  k: 'symbol',
                  what: 'var',
                  at: pos,
                  name: ident(),
                  root: false,
                  value: { k: 'num', value: 0, pos },
                }),
              )
            } else init.push(stmt(at, { k: 'eval', value: expression() }))
            if (!accept(',')) break
          }
          expect(';')
          const test = is(';') ? undefined : expression()
          expect(';')
          const step: Array<Expr> = []
          while (!is(')')) {
            step.push(expression())
            if (!accept(',')) break
          }
          return { init, test, step }
        })
        return make({ k: 'for', ...head, body: controlled('.for') })
      }
      case 'while': {
        const test = bracketed('(', ')', expression)
        return make({ k: 'while', test, body: controlled('.while') })
      }
      case 'function':
      case 'macro': {
        const id = rootName()
        const args = names('(', ')')
        return make({
          k: 'def',
          what: name,
          ...id,
          params: args.map((t) => t.value),
          paramsAt: args,
          body: block(),
        })
      }
      case 'pseudocommand': {
        const id = rootName()
        const args: Array<Token> = []
        while (!is('{')) {
          args.push(peek())
          ident()
          if (!accept(':')) break
        }
        return make({
          k: 'def',
          what: name,
          ...id,
          params: args.map((t) => t.value),
          paramsAt: args,
          body: block(),
        })
      }
      case 'return':
        return make({
          k: 'return',
          value: noArgument() ? undefined : expression(),
        })
      case 'print':
      case 'printnow':
        return make({ k: 'print', value: expression() })
      case 'error':
        return make({ k: 'error', value: expression() })
      case 'errorif': {
        const test = expression()
        accept(',')
        return make({ k: 'error', test, value: expression() })
      }
      case 'assert': {
        const label = expression()
        expect(',')
        if (is('{')) {
          block()
          expect(',')
          block()
          return make({ k: 'unsupported', name: '.assert with code blocks' })
        }
        const left = expression()
        expect(',')
        return make({ k: 'assert', name: label, left, right: expression() })
      }
      case 'asserterror': {
        const label = expression()
        expect(',')
        if (is('{')) {
          block()
          return make({
            k: 'unsupported',
            name: '.asserterror with a code block',
          })
        }
        return make({ k: 'asserterror', name: label, value: expression() })
      }
      case 'align':
        return make({ k: 'align', value: expression() })
      case 'pseudopc': {
        const value = expression()
        return make({ k: 'pseudopc', value, body: controlled('.pseudopc') })
      }
      case 'namespace':
        return make({
          k: 'namespace',
          at: peek(),
          name: ident(),
          body: block(),
        })
      case 'filenamespace':
        return make({ k: 'filenamespace', at: peek(), name: ident() })
      case 'zp':
        return make({ k: 'zp', body: block() })
      case 'define': {
        while (!is('{') && peek().type !== 'eof') next()
        block()
        return make({ k: 'unsupported', name: '.define' })
      }
      case 'segmentdef':
        return make({
          k: 'segmentdef',
          name: ident(),
          params: is('[') && !peek().nl ? params() : [],
        })
      case 'segment': {
        const id = ident()
        const own = is('[') && !peek().nl ? params() : undefined
        const label =
          peek().type === 'str' && !peek().nl ? expression() : undefined
        return make({ k: 'segment', name: id, params: own, block: label })
      }
      case 'segmentout':
        return make({ k: 'segmentout', params: params() })
      case 'file':
        return make({ k: 'outfile', params: params() })
      case 'disk': {
        // A name here is that of a plugin that writes disks
        if (peek().type === 'id') {
          next()
          params()
          if (is('{')) block()
          return make({ k: 'unsupported', name: '.disk with a plugin' })
        }
        const settings = params()
        const files = bracketed('{', '}', () => {
          const out: Array<Array<Param>> = []
          while (!is('}')) {
            out.push(params())
            if (!accept(',')) break
          }
          return out
        })
        return make({ k: 'disk', params: settings, files })
      }
      case 'memblock':
        return make({ k: 'memblock', name: expression() })
      case 'encoding':
        return make({ k: 'encoding', name: expression() })
      case 'cpu':
        return make({ k: 'cpu', name: ident('a CPU name') })
      case 'import': {
        const what = ident('binary, c64, text or source')
        if (what === 'source')
          return make({ k: 'importsource', name: expression() })
        if (what !== 'binary' && what !== 'c64' && what !== 'text')
          throw new AsmError(`.import can't import '${what}'`, tokens[i - 1])
        const [file, offset, length] = list()
        return make({ k: 'importdata', what, name: file, offset, length })
      }
      case 'break':
        if (!noArgument()) expression()
        return make({ k: 'break' })
      case 'watch':
        while (!noArgument()) next()
        return make({ k: 'nothing' })
      case 'importonce':
        return make({ k: 'nothing' })
      case 'plugin':
      case 'filemodify':
      case 'modify':
        while (!noArgument() && !is('{') && !is('[')) next()
        while (is('[')) params()
        if (is('{') && !peek().nl) block()
        return make({ k: 'unsupported', name: `.${name}` })
    }
    throw new AsmError(`There is no directive '.${name}'`, span(dot))
  }

  const out = statements()
  return out
}

const position = ({ file, line, col, endCol }: Pos): Pos => ({
  file,
  line,
  col,
  endCol,
})
