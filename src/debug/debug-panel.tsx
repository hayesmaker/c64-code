import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronLeft,
  ChevronRight,
  Redo2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { addressNames, parseAddress } from './address'
import { disassemble } from './disassemble'
import { ValueInput, parseHex } from './value-input'
import { WatchList, hitText } from './watch-list'
import type { ReactNode } from 'react'
import type { AsmSymbol } from '@/asm/types'
import type { Machine, Registers, Settable, Status } from './machine'
import type { SavedWatch } from './use-watches'

const hex = (n: number, digits = 2) => n.toString(16).padStart(digits, '0')

const ROWS = 12
const COLUMNS = 8
/** How often memory is read again while the program runs. */
const REFRESH = 250

/** Under the C64's screen: where the program is and what it's working on. */
export function DebugPanel({
  machine,
  status,
  version,
  symbols,
  watches,
  onWatches,
}: {
  machine: Machine
  status: Status
  /** Goes up whenever the C64 has stopped or started. */
  version: number
  symbols: Array<AsmSymbol>
  watches: Array<SavedWatch>
  onWatches: (watches: Array<SavedWatch>) => void
}) {
  const paused = status === 'paused'
  const names = useMemo(() => addressNames(symbols), [symbols])
  const [regs, setRegs] = useState<{
    now: Registers
    before: Registers
    version: number
  }>()
  useEffect(() => {
    if (!paused) return
    const now = machine.registers()
    setRegs((r) =>
      r?.version === version ? r : { now, before: r?.now ?? now, version },
    )
  }, [machine, paused, version])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto border-t border-rule text-sm">
      <div
        role="toolbar"
        aria-label="Debugger"
        className="flex h-9 shrink-0 items-center gap-1 border-b border-rule-soft px-2"
      >
        <Step
          label="Step over"
          keys="F10"
          disabled={!paused}
          onClick={() => machine.stepOver()}
        >
          <Redo2 />
        </Step>
        <Step
          label="Step into"
          keys="F11"
          disabled={!paused}
          onClick={() => machine.stepInto()}
        >
          <ArrowDownToLine />
        </Step>
        <Step
          label="Step out"
          keys="Shift+F11"
          disabled={!paused}
          onClick={() => machine.stepOut()}
        >
          <ArrowUpFromLine />
        </Step>
        <span role="status" className="ml-auto text-xs text-muted-foreground">
          {paused ? `Stopped at $${hex(machine.registers().pc, 4)}` : 'Running'}
        </span>
      </div>

      {paused && machine.hit && (
        <p
          role="alert"
          className="shrink-0 bg-warn px-3 py-1.5 text-xs text-warn-foreground"
        >
          {hitText(machine.hit, names)}
        </p>
      )}
      <div className={cn('shrink-0', !paused && 'opacity-50')}>
        {regs ? (
          <RegisterView
            {...regs}
            machine={paused ? machine : undefined}
            symbols={symbols}
          />
        ) : (
          <p className="px-3 py-2 text-muted-foreground">
            Click beside a line number to stop there, or pause.
          </p>
        )}
        {paused && (
          <table
            aria-label="Next instructions"
            className="mb-2 w-full font-mono text-xs"
          >
            <tbody>
              {disassemble(
                (a) => machine.read(a),
                machine.registers().pc,
                6,
                (a) => names.get(a),
              ).map((l, i) => (
                <tr
                  key={l.address}
                  className={cn(i === 0 && 'bg-warn text-warn-foreground')}
                >
                  <td className="py-0.5 pl-3">{hex(l.address, 4)}</td>
                  <td className="px-3 whitespace-nowrap opacity-60">
                    {l.bytes.map((b) => hex(b)).join(' ')}
                  </td>
                  <td className="w-full pr-3">{l.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <WatchList
        machine={machine}
        paused={paused}
        watches={watches}
        symbols={symbols}
        onChange={onWatches}
      />
      <MemoryView
        machine={machine}
        paused={paused}
        version={version}
        symbols={symbols}
      />
    </div>
  )
}

function Step({
  label,
  keys,
  children,
  ...button
}: {
  label: string
  keys: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      title={`${label} (${keys})`}
      aria-label={label}
      {...button}
    >
      {children}
    </Button>
  )
}

function RegisterView({
  now,
  before,
  machine,
  symbols,
}: {
  now: Registers
  before: Registers
  /** To change them with, when it's stopped. */
  machine: Machine | undefined
  symbols: Array<AsmSymbol>
}) {
  const [editing, setEditing] = useState<Settable | null>(null)
  const cell = (label: string, text: ReactNode, changed: boolean) => (
    <div key={label} className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn(changed && 'font-semibold text-primary')}>{text}</dd>
    </div>
  )
  const register = (r: Settable, next: Settable) => {
    const digits = r === 'pc' ? 4 : 2
    const label = r.toUpperCase()
    const text = hex(now[r], digits)
    if (!machine) return text
    if (editing !== r)
      return (
        <button
          type="button"
          title={`Change ${label}`}
          aria-label={`${label} ${text}: change it`}
          className={EDITABLE}
          onClick={() => setEditing(r)}
        >
          {text}
        </button>
      )
    return (
      <ValueInput
        value={now[r]}
        digits={digits}
        label={`New value of ${label}`}
        parse={(typed) =>
          parseHex(typed, digits) ??
          (r === 'pc' ? parseAddress(typed, symbols) : undefined)
        }
        onSet={(v) => machine.set(r, v)}
        onDone={() => setEditing(null)}
        onNext={() => setEditing(next)}
      />
    )
  }
  return (
    <dl
      aria-label="Registers"
      className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2 font-mono"
    >
      {cell('PC', register('pc', 'a'), false)}
      {cell('A', register('a', 'x'), now.a !== before.a)}
      {cell('X', register('x', 'y'), now.x !== before.x)}
      {cell('Y', register('y', 'pc'), now.y !== before.y)}
      {cell('SP', hex(now.sp), now.sp !== before.sp)}
      <div className="flex flex-col">
        <dt className="text-xs text-muted-foreground">Flags</dt>
        <dd className="flex gap-1">
          {(Object.keys(now.flags) as Array<keyof Registers['flags']>).map(
            (f) => (
              <button
                key={f}
                type="button"
                disabled={!machine}
                aria-label={`${f} ${now.flags[f] ? 'set' : 'clear'}`}
                title={now.flags[f] ? `Clear ${f}` : `Set ${f}`}
                className={cn(
                  machine && EDITABLE,
                  now.flags[f] ? '' : 'opacity-30',
                  now.flags[f] !== before.flags[f] &&
                    'font-semibold text-primary opacity-100',
                )}
                onClick={() => machine?.setFlag(f, !now.flags[f])}
              >
                {now.flags[f] ? f : f.toLowerCase()}
              </button>
            ),
          )}
        </dd>
      </div>
      {cell('Raster', String(now.line), false)}
    </dl>
  )
}

/** Something that can be clicked to change it. */
const EDITABLE =
  'rounded-xs hover:bg-accent hover:text-accent-foreground focus-visible:outline focus-visible:outline-primary'

/** A screen code or PETSCII letter as text, for spotting messages. */
const glyph = (b: number) => {
  const c = b & 0x7f
  if (c >= 1 && c <= 26) return String.fromCharCode(96 + c)
  if (c >= 65 && c <= 90) return String.fromCharCode(c)
  return c >= 32 && c < 64 ? String.fromCharCode(c) : '·'
}

function MemoryView({
  machine,
  paused,
  version,
  symbols,
}: {
  machine: Machine
  paused: boolean
  version: number
  symbols: Array<AsmSymbol>
}) {
  const [typed, setTyped] = useState('$0400')
  const [base, setBase] = useState(0x0400)
  /** Which byte is being changed. */
  const [editing, setEditing] = useState<number | null>(null)
  const [view, setView] = useState<{
    base: number
    version: number
    bytes: Array<number>
    changed: ReadonlySet<number>
  }>()

  useEffect(() => {
    const look = () => {
      const bytes = Array.from({ length: ROWS * COLUMNS }, (_, i) =>
        machine.read(base + i),
      )
      setView((v) => {
        if (v?.base === base && v.version === version && paused) return v
        const changed = new Set<number>()
        if (paused && v?.base === base)
          bytes.forEach((b, i) => b !== v.bytes[i] && changed.add(i))
        return { base, version, bytes, changed }
      })
    }
    look()
    if (paused) return
    const timer = setInterval(look, REFRESH)
    return () => clearInterval(timer)
  }, [machine, base, paused, version])

  const go = (to: number) => {
    setBase(to & 0xffff)
    setTyped(`$${hex(to & 0xffff, 4)}`)
  }
  const wrong = parseAddress(typed, symbols) === undefined

  return (
    <section aria-label="Memory" className="border-t border-rule-soft pb-2">
      <form
        className="flex items-center gap-1 px-3 py-2"
        onSubmit={(e) => {
          e.preventDefault()
          const to = parseAddress(typed, symbols)
          if (to !== undefined) setBase(to)
        }}
      >
        <label className="flex min-w-0 flex-1 items-center gap-2">
          Memory
          <input
            value={typed}
            spellCheck={false}
            autoComplete="off"
            aria-label="Address or name"
            aria-invalid={wrong}
            title="An address such as $0400, or a name from your program. Enter to go there"
            className={cn(
              'h-7 min-w-0 flex-1 rounded-md border border-rule bg-paper px-2 font-mono text-xs',
              wrong && 'border-destructive',
            )}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Memory before"
          onClick={() => go(base - ROWS * COLUMNS)}
        >
          <ChevronLeft />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Memory after"
          onClick={() => go(base + ROWS * COLUMNS)}
        >
          <ChevronRight />
        </Button>
      </form>
      {view && (
        <table aria-label="Memory contents" className="font-mono text-xs">
          <tbody>
            {Array.from({ length: ROWS }, (_, r) => {
              const from = r * COLUMNS
              const row = view.bytes.slice(from, from + COLUMNS)
              return (
                <tr key={r}>
                  <th className="pr-3 pl-3 text-left font-normal text-muted-foreground">
                    {hex((view.base + from) & 0xffff, 4)}
                  </th>
                  {row.map((b, i) => (
                    <td
                      key={i}
                      className={cn(
                        'pr-1.5',
                        b === 0 && 'text-data-zero',
                        view.changed.has(from + i) &&
                          'font-semibold text-primary',
                      )}
                    >
                      {!paused ? (
                        hex(b)
                      ) : editing === from + i ? (
                        <ValueInput
                          value={b}
                          label={`New value at $${hex((view.base + from + i) & 0xffff, 4)}`}
                          onSet={(v) => machine.write(view.base + from + i, v)}
                          onDone={() => setEditing(null)}
                          onNext={() =>
                            setEditing((from + i + 1) % (ROWS * COLUMNS))
                          }
                        />
                      ) : (
                        <button
                          type="button"
                          title="Change this byte"
                          tabIndex={from + i ? -1 : undefined}
                          className={EDITABLE}
                          onClick={() => setEditing(from + i)}
                        >
                          {hex(b)}
                        </button>
                      )}
                    </td>
                  ))}
                  <td
                    className="pl-2 whitespace-pre text-muted-foreground"
                    title="As text: screen codes in small letters, PETSCII in capitals"
                  >
                    {row.map(glyph).join('')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
