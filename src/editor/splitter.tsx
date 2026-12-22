import { useState } from 'react'
import { cn } from '@/lib/utils'

/** A panel size the user can drag, remembered on this device. */
export function useStoredSize(
  key: string,
  initial: number,
  min: number,
  max: number,
) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  const [size, setSize] = useState(() => {
    const saved = Number(localStorage.getItem(key))
    return saved ? clamp(saved) : initial
  })
  return {
    size,
    min,
    max,
    set: (n: number) => {
      const next = clamp(n)
      setSize(next)
      localStorage.setItem(key, String(next))
    },
  }
}

/** The line between two panels: drag it, or focus it and use the arrow keys. */
export function Splitter({
  label,
  direction,
  panel,
  grows,
}: {
  label: string
  /** Which way the line runs. */
  direction: 'vertical' | 'horizontal'
  panel: ReturnType<typeof useStoredSize>
  /** 1 if dragging right / down makes the panel bigger, else -1. */
  grows: 1 | -1
}) {
  const vertical = direction === 'vertical'
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={direction}
      aria-valuenow={panel.size}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      className={cn(
        'relative z-10 shrink-0 touch-none outline-none hover:bg-primary/40 focus-visible:bg-primary/60',
        vertical
          ? '-mx-1 w-2 cursor-col-resize'
          : '-my-1 h-2 cursor-row-resize',
      )}
      onPointerDown={(e) => {
        e.preventDefault()
        const target = e.currentTarget
        target.setPointerCapture(e.pointerId)
        const from = vertical ? e.clientX : e.clientY
        const start = panel.size
        target.onpointermove = (m) =>
          panel.set(start + ((vertical ? m.clientX : m.clientY) - from) * grows)
        target.onpointerup = target.onpointercancel = () => {
          target.onpointermove = null
        }
      }}
      onKeyDown={(e) => {
        const step = {
          ArrowLeft: vertical ? -16 : 0,
          ArrowRight: vertical ? 16 : 0,
          ArrowUp: vertical ? 0 : -16,
          ArrowDown: vertical ? 0 : 16,
        }[e.key]
        if (!step) return
        e.preventDefault()
        panel.set(panel.size + step * grows)
      }}
    />
  )
}
