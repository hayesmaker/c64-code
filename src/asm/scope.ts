import type { Stmt } from './ast'
import type { Value } from './values'
import type { Definition as Site } from './types'

export type SymbolKind = 'label' | 'const' | 'var'

export interface Sym {
  kind: SymbolKind
  value: Value
  /**
   * The value rests on something further down the source. Instructions using
   * it take the absolute form, even if it turns out to be in the zero page.
   */
  late: boolean
  /** Where it's defined, for the editor. */
  site?: Site
  /** Labels inside: `label.inner`. */
  scope?: Scope
  /** One scope for each time round a loop: `label[2].inner`. */
  runs?: Array<Scope>
}

export type Definition = Extract<Stmt, { k: 'def' }>

export interface Callable {
  def: Definition
  /** Where it was defined: its body sees the names there. */
  scope: Scope
  site: Site
}

/**
 * Names in one part of the source. Every pass builds the scopes afresh, and
 * each keeps hold of its counterpart from the pass before (`prev`), which is
 * where the values of labels further down come from.
 */
export class Scope {
  readonly symbols = new Map<string, Sym>()
  readonly multi = new Map<string, Array<Sym>>()
  readonly children = new Map<string, Scope>()
  private readonly counts = new Map<string, number>()
  /** Set on namespaces, which hold functions, macros and pseudocommands. */
  callables?: Map<string, Callable>
  /** Labels known to be in the zero page (declared inside .zp). */
  zeroPage?: Set<string>
  /** Name used in symbol lists; undefined for anonymous scopes. */
  label?: string

  constructor(
    readonly parent: Scope | undefined,
    public prev: Scope | undefined,
  ) {}

  /**
   * A scope inside this one, matched with the last pass's by the statement
   * that opens it and how many times that has happened.
   */
  child(key: string | number, parent: Scope = this): Scope {
    const count = this.counts.get(String(key)) ?? 0
    this.counts.set(String(key), count + 1)
    const full = `${key}:${count}`
    const scope = new Scope(parent, this.prev?.children.get(full))
    this.children.set(full, scope)
    return scope
  }

  namespace(name: string): Scope {
    const own = this.symbols.get(name)?.scope
    if (own) return own
    const scope = new Scope(this, this.prev?.children.get(`ns:${name}`))
    this.children.set(`ns:${name}`, scope)
    scope.callables = new Map()
    scope.label = name
    this.symbols.set(name, { kind: 'const', value: null, late: false, scope })
    return scope
  }

  get root(): Scope {
    let s: Scope = this
    while (s.parent) s = s.parent
    return s
  }

  /** The nearest enclosing namespace. */
  get home(): Scope {
    let s: Scope = this
    while (!s.callables && s.parent) s = s.parent
    return s
  }

  callable(kind: string, name: string): Callable | undefined {
    for (let s: Scope | undefined = this; s; s = s.parent) {
      const found = s.callables?.get(`${kind} ${name}`)
      if (found) return found
    }
    return undefined
  }

  /** A name in this very scope: defined already, or a label the last pass saw. */
  own(name: string): Sym | undefined {
    const now = this.symbols.get(name)
    if (now) return now
    const before = this.prev?.symbols.get(name)
    if (!before && this.zeroPage?.has(name))
      return { kind: 'label', value: 0, late: false }
    if (before && (before.kind === 'label' || before.scope))
      return this.zeroPage?.has(name) ? before : { ...before, late: true }
    return undefined
  }

  find(name: string): Sym | undefined {
    for (let s: Scope | undefined = this; s; s = s.parent) {
      const found = s.own(name)
      if (found) return found
    }
    return undefined
  }

  /** `!name+` and `!name-`, counted in this scope and then outwards. */
  findMulti(name: string, steps: number): Sym | undefined {
    let left = Math.abs(steps)
    for (let s: Scope | undefined = this; s; s = s.parent) {
      const seen = s.multi.get(name) ?? []
      if (steps < 0) {
        if (seen.length >= left) return seen[seen.length - left]
        left -= seen.length
      } else {
        const all = s.prev?.multi.get(name) ?? []
        const ahead = all.length - seen.length
        if (ahead >= left) return { ...all[seen.length + left - 1], late: true }
        left -= Math.max(0, ahead)
      }
    }
    return undefined
  }
}
