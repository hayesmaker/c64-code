import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { parseAddress } from './address'
import type { AsmSymbol } from '@/asm/types'
import type { Hit, Machine, Watch } from './machine'
import type { SavedWatch } from './use-watches'

const hex = (n: number, digits = 2) => n.toString(16).padStart(digits, '0')

const WHEN: Record<Watch['when'], string> = {
  change: 'changes',
  write: 'is written',
  read: 'is read',
}

/** Why it stopped, if it was for a watch. */
export function hitText(hit: Hit, names: Map<number, string>): string {
  const name = names.get(hit.address)
  const where = `${name ? `${name} ` : ''}$${hex(hit.address, 4)}`
  if (hit.when === 'change')
    return `${where} changed from ${hex(hit.before ?? 0)} to ${hex(hit.after ?? 0)}, just before this`
  return `This is about to ${hit.when} ${where}`
}

/** Memory that stops the program when something happens to it. */
export function WatchList({
  machine,
  paused,
  watches,
  symbols,
  onChange,
}: {
  machine: Machine
  paused: boolean
  watches: Array<SavedWatch>
  symbols: Array<AsmSymbol>
  onChange: (watches: Array<SavedWatch>) => void
}) {
  const [typed, setTyped] = useState('')
  const [when, setWhen] = useState<Watch['when']>('change')
  const address = parseAddress(typed, symbols)
  const wrong = typed.trim() !== '' && address === undefined
  const slow = watches.some(
    (w) => w.when !== 'change' && parseAddress(w.where, symbols) !== undefined,
  )
  return (
    <section
      aria-label="Stop when"
      className="shrink-0 border-t border-rule-soft px-3 py-2"
    >
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (address === undefined) return
          const added = { where: typed.trim(), when }
          if (!watches.some((w) => w.where === added.where && w.when === when))
            onChange([...watches, added])
          setTyped('')
        }}
      >
        <span className="shrink-0">Stop when</span>
        <input
          value={typed}
          spellCheck={false}
          autoComplete="off"
          aria-label="Address to watch"
          aria-invalid={wrong}
          placeholder="$d020 or a name"
          title="An address such as $d020, or a name from your program"
          className={cn(
            'h-7 min-w-0 flex-1 rounded-md border border-rule bg-paper px-2 font-mono text-xs',
            wrong && 'border-destructive',
          )}
          onChange={(e) => setTyped(e.target.value)}
        />
        <select
          value={when}
          aria-label="What happens to it"
          className="h-7 rounded-md border border-rule bg-paper px-1 text-xs"
          onChange={(e) => setWhen(e.target.value as Watch['when'])}
        >
          {Object.entries(WHEN).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <Button
          type="submit"
          variant="outline"
          size="xs"
          disabled={address === undefined}
        >
          Add
        </Button>
      </form>
      {watches.length > 0 && (
        <ul className="mt-1.5">
          {watches.map((w, i) => {
            const at = parseAddress(w.where, symbols)
            return (
              <li
                key={`${w.where} ${w.when}`}
                className="flex items-center gap-2 text-xs"
              >
                <span className="font-mono">{w.where}</span>
                <span className="text-muted-foreground">{WHEN[w.when]}</span>
                <span className="ml-auto text-muted-foreground">
                  {at === undefined
                    ? 'not in this program'
                    : paused && `now ${hex(machine.read(at))}`}
                </span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Don’t stop when ${w.where} ${WHEN[w.when]}`}
                  onClick={() => onChange(watches.filter((_, n) => n !== i))}
                >
                  <X />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {slow && (
        <p className="mt-1 text-xs text-muted-foreground">
          Looking out for reads and writes slows the C64 down, and its sound is
          off meanwhile. “Changes” runs at full speed.
        </p>
      )}
    </section>
  )
}
