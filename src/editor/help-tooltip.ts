import { StateEffect, StateField } from '@codemirror/state'
import { closeHoverTooltips, hoverTooltip, showTooltip } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import type { Command, Tooltip, EditorView } from '@codemirror/view'
import type { Definition } from '@/asm/types'
import { BASES, numberAt, writeAs } from './numbers'
import type { Help } from './code-index'
import type { NumberAt } from './numbers'

type Lookup = (line: number, col: number) => Help | undefined

function el(tag: string, className = '', text = ''): HTMLElement {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}

const MUTED = 'text-muted-foreground'

export function helpContent(help: Help): HTMLElement {
  const box = el('div', 'max-w-md px-3 py-2 text-sm')
  box.setAttribute('aria-label', 'Help')
  if (help.k === 'name') describeName(box, help)
  else describeOpcode(box, help)
  return box
}

/** A number written each way; clicking one puts it in the code. */
function numberContent(view: EditorView, number: NumberAt): HTMLElement {
  const box = el('div', 'px-1 py-1 text-sm')
  box.setAttribute('aria-label', 'Help')
  for (const base of BASES) {
    const here = base === number.base
    const row = el(
      'button',
      `flex w-full gap-3 rounded px-2 py-0.5 text-left ${here ? '' : 'cursor-pointer hover:bg-muted'}`,
    ) as HTMLButtonElement
    row.type = 'button'
    row.disabled = here
    if (here) row.setAttribute('aria-current', 'true')
    else row.title = `Write it in ${base}`
    row.append(
      el('span', `w-14 ${MUTED}`, base[0].toUpperCase() + base.slice(1)),
      el(
        'span',
        `font-mono ${here ? 'font-semibold text-primary' : ''}`,
        number.written[base],
      ),
    )
    // Not on click: the editor would lose the keyboard first.
    row.addEventListener('mousedown', (e) => e.preventDefault())
    row.addEventListener('click', () => writeAs(view, number, base))
    box.append(row)
  }
  box.append(
    el('div', `px-2 pt-1 text-xs ${MUTED}`, 'Click one to use it, or press F4'),
  )
  return box
}

function describeOpcode(
  box: HTMLElement,
  { help, used }: Extract<Help, { k: 'opcode' }>,
) {
  const title = el('div')
  title.append(
    el('strong', 'font-mono', help.name),
    el('span', '', `  ${help.does}`),
  )
  const notes = [
    help.flags === 'all'
      ? 'Changes all flags'
      : help.flags
        ? `Changes ${help.flags}`
        : 'Changes no flags',
    ...(help.undocumented ? ['Undocumented'] : []),
  ]
  box.append(title, el('div', `text-xs ${MUTED}`, notes.join(' · ')))

  const timed = help.modes.some((m) => m.cycles !== undefined)
  const table = el('table', 'mt-2 font-mono text-xs')
  const row = (cell: string, texts: Array<string>, className: string) => {
    const tr = el('tr', className)
    tr.append(...texts.map((t) => el(cell, 'py-0.5 pr-4 text-left', t)))
    table.append(tr)
    return tr
  }
  row(
    'th',
    ['', 'Bytes', ...(timed ? ['Cycles'] : []), 'Opcode'],
    `${MUTED} font-sans`,
  )
  for (const m of help.modes) {
    const here = used.has(m.opcode)
    const tr = row(
      'td',
      [
        m.example,
        String(m.bytes),
        ...(timed ? [`${m.cycles}${m.extra ? '+' : ''}`] : []),
        `$${m.opcode.toString(16).padStart(2, '0')}`,
      ],
      here ? 'font-semibold text-primary' : '',
    )
    if (here) tr.setAttribute('aria-current', 'true')
  }
  box.append(table)
  const extra = help.modes.find((m) => m.extra)?.extra
  if (extra)
    box.append(
      el(
        'div',
        `mt-1 text-xs ${MUTED}`,
        extra === 'page'
          ? '+ 1 more when the index crosses into another page'
          : '+ 1 more when it branches, 2 if that’s into another page',
      ),
    )
}

function describeName(
  box: HTMLElement,
  { definition: d, comment, now }: Extract<Help, { k: 'name' }>,
) {
  const title = el('div')
  title.append(
    el('span', MUTED, `${d.kind} `),
    el('strong', 'font-mono', signature(d)),
  )
  if (d.value !== undefined)
    title.append(el('span', 'font-mono', ` = ${show(d.value)}`))
  box.append(title)
  if (now !== undefined)
    box.append(el('div', 'font-mono text-primary', `now holds ${show(now)}`))
  if (comment) box.append(el('div', 'mt-1 whitespace-pre-wrap', comment))
  box.append(
    el('div', `mt-1 font-mono text-xs ${MUTED}`, `${d.file}:${d.line}`),
  )
}

export function signature(d: Definition): string {
  const params = d.params ?? []
  if (d.kind === 'macro' || d.kind === 'function')
    return `${d.name}(${params.join(', ')})`
  if (d.kind === 'struct') return `${d.name} { ${params.join(', ')} }`
  if (d.kind === 'pseudocommand')
    return `${d.name} ${params.join(' : ')}`.trim()
  return d.name || '!'
}

export function show(value: number | string | boolean): string {
  if (typeof value === 'string')
    return JSON.stringify(value.length > 60 ? `${value.slice(0, 60)}…` : value)
  if (typeof value === 'boolean' || !Number.isInteger(value) || value < 0)
    return String(value)
  const hex = value.toString(16)
  return `$${hex.padStart(hex.length > 2 ? 4 : 2, '0')} (${value})`
}

const place = (view: EditorView, pos: number): [number, number] => {
  const line = view.state.doc.lineAt(pos)
  return [line.number, pos - line.from + 1]
}

const setHelp = StateEffect.define<Tooltip | null>()

const helpField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setHelp)) return e.value
    return tr.docChanged || tr.selection ? null : value
  },
  provide: (f) => showTooltip.from(f),
})

/** Help on the word under the pointer, or (F1) at the cursor. */
export function helpTooltips(lookup: Lookup): {
  extension: Extension
  open: Command
  close: Command
} {
  const tooltip = (view: EditorView, pos: number): Tooltip | null => {
    const number = numberAt(view.state, pos)
    if (number)
      return {
        pos: number.from,
        end: number.to,
        above: true,
        create: () => ({ dom: numberContent(view, number) }),
      }
    const help = lookup(...place(view, pos))
    if (!help) return null
    return { pos, above: true, create: () => ({ dom: helpContent(help) }) }
  }
  return {
    extension: [
      // Not on top of the one that F1 opened
      hoverTooltip(
        (view, pos) =>
          view.state.field(helpField) ? null : tooltip(view, pos),
        { hideOnChange: true },
      ),
      helpField,
    ],
    open: (view) => {
      const found = tooltip(view, view.state.selection.main.head)
      // It takes the place of the pointer's, and stays when that moves away.
      if (found)
        view.dispatch({ effects: [closeHoverTooltips, setHelp.of(found)] })
      // Even without help to show, F1 shouldn't open the browser's own.
      return true
    },
    close: (view) => {
      if (!view.state.field(helpField)) return false
      view.dispatch({ effects: setHelp.of(null) })
      return true
    },
  }
}
