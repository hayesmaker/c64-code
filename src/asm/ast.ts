import type { Pos } from './types'

export type Expr = { pos: Pos } & (
  | { k: 'num'; value: number }
  | { k: 'str'; value: string }
  | { k: 'char'; value: string }
  /** `root`: written with @, looked up in the root scope. */
  /** `at`, here and below: the place of the name alone. */
  | { k: 'id'; name: string; at: Pos; root: boolean }
  | { k: 'field'; object: Expr; name: string; at: Pos }
  | { k: 'index'; object: Expr; index: Expr }
  | {
      k: 'call'
      name: string
      at: Pos
      root: boolean
      object?: Expr
      args: Array<Expr>
    }
  | { k: 'unary'; op: string; arg: Expr }
  | { k: 'binary'; op: string; left: Expr; right: Expr }
  | { k: 'ternary'; test: Expr; yes: Expr; no: Expr }
  | { k: 'assign'; op: string; target: Expr; value: Expr }
  /** `x++` and `x--`: `by` is 1 or -1. */
  | { k: 'step'; target: Expr; by: number }
  /** `*`, the current address. */
  | { k: 'pc' }
  | { k: 'multi'; name: string; steps: number }
  /** `[a, b]`, a pattern in .fill. */
  | { k: 'pattern'; items: Array<Expr> }
)

/** How an instruction's argument is written. */
export type ArgMode =
  'none' | 'imm' | 'abs' | 'abx' | 'aby' | 'ind' | 'izx' | 'izy'

export interface Operand {
  mode: ArgMode
  expr?: Expr
  /** Second argument of 65C02's bbr / bbs. */
  second?: Expr
  /** `ldx tmp:#0`: a label on the argument's address. */
  label?: { name: string; multi: boolean; pos: Pos }
}

export interface Param {
  name: string
  value: Expr | undefined
  pos: Pos
}

export interface LabelDef {
  name: string
  at: Pos
  root: boolean
  multi: boolean
}

export type Stmt = { pos: Pos; id: number } & (
  | { k: 'label'; label: LabelDef; body?: Stmt }
  | { k: 'instr'; name: string; ext: string; arg: Operand }
  | { k: 'block'; body: Array<Stmt> }
  | { k: 'file'; path: string; body: Array<Stmt> }
  | { k: 'macro'; name: string; at: Pos; root: boolean; args: Array<Expr> }
  | { k: 'pseudo'; name: string; at: Pos; root: boolean; args: Array<Operand> }
  | {
      k: 'def'
      what: 'function' | 'macro' | 'pseudocommand'
      name: string
      at: Pos
      root: boolean
      params: Array<string>
      paramsAt: Array<Pos>
      body: Array<Stmt>
    }
  | { k: 'org'; start: Expr; name?: Expr; virtual: boolean }
  | { k: 'data'; size: 1 | 2 | 4; values: Array<Expr> }
  | { k: 'text'; value: Expr }
  | {
      k: 'fill'
      what: 'fill' | 'fillword' | 'lohifill'
      count: Expr
      value: Expr
    }
  | {
      k: 'symbol'
      what: 'var' | 'const' | 'label'
      name: string
      at: Pos
      root: boolean
      value: Expr
      body?: Stmt
    }
  | { k: 'enum'; items: Array<{ name: string; value?: Expr; pos: Pos }> }
  | { k: 'struct'; name: string; at: Pos; fields: Array<string> }
  | { k: 'eval'; value: Expr }
  | { k: 'if'; test: Expr; yes: Stmt; no?: Stmt }
  | { k: 'for'; init: Array<Stmt>; test?: Expr; step: Array<Expr>; body: Stmt }
  | { k: 'while'; test: Expr; body: Stmt }
  | { k: 'return'; value?: Expr }
  | { k: 'print'; value: Expr }
  | { k: 'error'; value: Expr; test?: Expr }
  | { k: 'assert'; name: Expr; left: Expr; right: Expr }
  | { k: 'asserterror'; name: Expr; value: Expr }
  | { k: 'align'; value: Expr }
  | { k: 'pseudopc'; value: Expr; body: Stmt }
  | { k: 'namespace'; name: string; at: Pos; body: Array<Stmt> }
  | { k: 'filenamespace'; name: string; at: Pos }
  | { k: 'zp'; body: Array<Stmt> }
  | { k: 'segmentdef'; name: string; params: Array<Param> }
  | { k: 'segment'; name: string; params?: Array<Param>; block?: Expr }
  | { k: 'segmentout'; params: Array<Param> }
  | { k: 'outfile'; params: Array<Param> }
  | { k: 'disk'; params: Array<Param>; files: Array<Array<Param>> }
  | { k: 'memblock'; name: Expr }
  | { k: 'encoding'; name: Expr }
  | { k: 'cpu'; name: string }
  | {
      k: 'importdata'
      what: 'binary' | 'c64' | 'text'
      name: Expr
      offset?: Expr
      length?: Expr
    }
  | { k: 'importsource'; name: Expr }
  | { k: 'break' }
  | { k: 'unsupported'; name: string }
  | { k: 'nothing' }
)
