import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * A number being changed in place. Enter or leaving keeps it, Tab goes on to
 * the next one, Escape leaves it as it was.
 */
export function ValueInput({
  value,
  label,
  digits = 2,
  parse = (text) => parseHex(text, digits),
  onSet,
  onDone,
  onNext,
}: {
  value: number
  label: string
  digits?: number
  parse?: (text: string) => number | undefined
  onSet: (value: number) => void
  onDone: () => void
  onNext?: () => void
}) {
  const [text, setText] = useState(value.toString(16).padStart(digits, '0'))
  /** Going away loses the focus too: only the first of the two counts. */
  const finished = useRef(false)
  const typed = parse(text)
  const finish = (keep: boolean, next?: () => void) => {
    if (finished.current) return
    if (keep && typed === undefined && next) return
    finished.current = true
    if (keep && typed !== undefined && typed !== value) onSet(typed)
    onDone()
    next?.()
  }
  return (
    <input
      autoFocus
      value={text}
      aria-label={label}
      aria-invalid={typed === undefined}
      spellCheck={false}
      autoComplete="off"
      style={{ width: `${Math.max(digits, text.length)}ch` }}
      className={cn(
        'bg-accent font-mono text-accent-foreground outline outline-primary',
        typed === undefined && 'outline-destructive',
      )}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && typed !== undefined) finish(true)
        else if (e.key === 'Escape') finish(false)
        else if (e.key === 'Tab' && !e.shiftKey && onNext) {
          e.preventDefault()
          finish(true, onNext)
        }
      }}
    />
  )
}

/** Hex digits, with or without the $. */
export function parseHex(text: string, digits: number): number | undefined {
  const m = /^\$?([0-9a-f]+)$/i.exec(text.trim())
  return m && m[1].length <= digits ? parseInt(m[1], 16) : undefined
}
