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
import type { ReactNode } from 'react'
import type { AsmSymbol } from '@/asm/types'
import type { Machine, Registers, Status } from './machine'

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
}: {
  machine: Machine
  status: Status
  /** Goes up whenever the C64 has stopped or started. */
  version: number
  symbols: Array<AsmSymbol>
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

      <div className={cn('shrink-0', !paused && 'opacity-50')}>
        {regs ? (
          <RegisterView {...regs} />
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

function RegisterView({ now, before }: { now: Registers; before: Registers }) {
  const cell = (label: string, text: string, changed: boolean) => (
    <div key={label} className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn(changed && 'font-semibold text-primary')}>{text}</dd>
    </div>
  )
  return (
    <dl
      aria-label="Registers"
      className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2 font-mono"
    >
      {cell('PC', hex(now.pc, 4), false)}
      {(['a', 'x', 'y', 'sp'] as const).map((r) =>
        cell(r.toUpperCase(), hex(now[r]), now[r] !== before[r]),
      )}
      <div className="flex flex-col">
        <dt className="text-xs text-muted-foreground">Flags</dt>
        <dd className="flex gap-1">
          {(Object.keys(now.flags) as Array<keyof Registers['flags']>).map(
            (f) => (
              <span
                key={f}
                aria-label={`${f} ${now.flags[f] ? 'set' : 'clear'}`}
                className={cn(
                  now.flags[f] ? '' : 'opacity-30',
                  now.flags[f] !== before.flags[f] &&
                    'font-semibold text-primary opacity-100',
                )}
              >
                {now.flags[f] ? f : f.toLowerCase()}
              </span>
            ),
          )}
        </dd>
      </div>
      {cell('Raster', String(now.line), false)}
    </dl>
  )
}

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
                      {hex(b)}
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
