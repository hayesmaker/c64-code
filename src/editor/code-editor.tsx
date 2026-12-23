import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands'
import { bracketMatching, indentUnit } from '@codemirror/language'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { lintGutter, setDiagnostics } from '@codemirror/lint'
import { isBuildList } from '@/asm/build-list'
import { completions, kickAssembler } from './asm-language'
import { buildList, buildListCompletions } from './build-list-language'
import { breakpointGutter, showBreakpoints, showStopped } from './breakpoints'
import { helpTooltips } from './help-tooltip'
import { switchNumber } from './numbers'
import { textChanges } from './text-changes'
import type { Command } from '@codemirror/view'
import type { Diagnostic } from '@/asm/types'
import type { Known } from './asm-language'
import type { Help, Place } from './code-index'

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--primary)' },
  '.cm-cursor': { borderLeftColor: 'var(--primary)', borderLeftWidth: '2px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--data-zero)',
    borderRight: '1px solid var(--rule-soft)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--primary) 6%, transparent)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--foreground)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    {
      backgroundColor: 'color-mix(in srgb, var(--primary) 24%, transparent)',
    },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--primary) 14%, transparent)',
  },
  '.cm-tooltip, .cm-panels': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    borderColor: 'var(--rule-soft)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--primary)',
    color: 'var(--primary-foreground)',
  },
  '.cm-textfield, .cm-button': {
    backgroundColor: 'var(--paper)',
    backgroundImage: 'none',
    color: 'var(--foreground)',
    borderColor: 'var(--rule)',
  },
})

export interface Jump {
  path: string
  line: number
  col: number
  /** Leave the keyboard where it is. */
  quiet?: boolean
  /** Changes each time, so jumping to the same place twice works. */
  id: number
}

/** What the editor can ask and do about the names in the code. */
export interface Names {
  known: Known
  help: (at: Place) => Help | undefined
  goToDefinition: (at: Place) => void
  findUses: (at: Place) => void
  rename: (at: Place) => void
  /** Back to where the last jump left from. */
  goBack: () => void
}

/** Where this file stops the program, and has stopped it. */
export interface Stops {
  lines: Array<number>
  /** Whether a line has an instruction to stop at. */
  live: (line: number) => boolean
  /** Line the C64 is stopped at. */
  at: number | null
  onToggle: (file: string, line: number) => void
  /** Editing moved them. */
  onMove: (file: string, lines: Array<number>) => void
}

/** The code of one project's text files. Each file keeps its own undo history. */
export function CodeEditor({
  path,
  text,
  diagnostics,
  names,
  stops,
  jump,
  onChange,
}: {
  path: string
  text: string
  diagnostics: Array<Diagnostic>
  names: Names
  stops: Stops
  jump: Jump | null
  onChange: (path: string, text: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const states = useRef(new Map<string, { state: EditorState; top: number }>())
  const shown = useRef(path)
  const latest = useRef({ onChange, names, stops })
  latest.current = { onChange, names, stops }

  const create = useRef((file: string, doc: string) => {
    const at = (v: EditorView, pos = v.state.selection.main.head): Place => {
      const line = v.state.doc.lineAt(pos)
      return { file, line: line.number, col: pos - line.from + 1 }
    }
    const ask =
      (what: 'goToDefinition' | 'findUses' | 'rename'): Command =>
      (v) => {
        latest.current.names[what](at(v))
        return true
      }
    const goBack: Command = () => {
      latest.current.names.goBack()
      return true
    }
    const help = helpTooltips((line, col) =>
      latest.current.names.help({ file, line, col }),
    )
    return EditorState.create({
      doc,
      extensions: [
        breakpointGutter(
          (line) => latest.current.stops.onToggle(file, line),
          (lines) => latest.current.stops.onMove(file, lines),
        ),
        lineNumbers(),
        lintGutter(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        drawSelection(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        autocompletion({
          override: [
            isBuildList(file)
              ? buildListCompletions
              : completions(() => latest.current.names.known),
          ],
        }),
        indentUnit.of('    '),
        new Compartment().of(EditorState.tabSize.of(4)),
        help.extension,
        EditorView.domEventHandlers({
          mousedown: (e, v) => {
            if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
            if (pos === null) return false
            e.preventDefault()
            latest.current.names.goToDefinition(at(v, pos))
            return true
          },
        }),
        keymap.of([
          { key: 'F1', run: help.open },
          { key: 'Escape', run: help.close },
          {
            key: 'F9',
            run: (v) => {
              latest.current.stops.onToggle(file, at(v).line)
              return true
            },
          },
          { key: 'F12', run: ask('goToDefinition') },
          { key: 'Shift-F12', run: ask('findUses') },
          { key: 'F2', run: ask('rename') },
          { key: 'F4', run: switchNumber },
          { key: 'Alt-ArrowLeft', mac: 'Ctrl--', run: goBack },
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...searchKeymap,
          ...historyKeymap,
          // Ctrl+Enter runs the program (see Workbench).
          ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter'),
          indentWithTab,
        ]),
        isBuildList(file) ? buildList() : kickAssembler(),
        theme,
        EditorView.contentAttributes.of({ 'aria-label': `Code: ${file}` }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged)
            latest.current.onChange(file, u.state.doc.toString())
        }),
      ],
    })
  })

  // One view for the page's life; files swap their states in and out of it.
  useEffect(() => {
    if (!host.current) return
    const v = new EditorView({ parent: host.current })
    view.current = v
    shown.current = ''
    return () => {
      view.current = null
      v.destroy()
    }
  }, [])

  useEffect(() => {
    const v = view.current
    if (!v) return
    if (shown.current !== path) {
      if (shown.current)
        states.current.set(shown.current, {
          state: v.state,
          top: v.scrollDOM.scrollTop,
        })
      const saved = states.current.get(path)
      v.setState(saved?.state ?? create.current(path, text))
      v.scrollDOM.scrollTop = saved?.top ?? 0
      shown.current = path
      v.focus()
    }
    // Changed from outside (a name renamed, a file replaced by an import)
    const changes = textChanges(
      v.state.doc.toString(),
      text.replace(/\r\n?/g, '\n'),
    )
    if (changes.length) v.dispatch({ changes })
  }, [path, text])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const { doc } = v.state
    const own = diagnostics
      .filter((d) => d.file === path && d.line <= doc.lines)
      .map((d) => {
        const line = doc.line(d.line)
        const from = Math.min(line.from + d.col - 1, line.to)
        return {
          from,
          to: Math.max(from, Math.min(line.from + d.endCol - 1, line.to)),
          severity: d.severity,
          message: d.message,
        }
      })
    v.dispatch(setDiagnostics(v.state, own))
  }, [diagnostics, path])

  const { lines: stopLines, live, at: stoppedAt } = stops
  useEffect(() => {
    if (view.current) showBreakpoints(view.current, stopLines, live)
  }, [stopLines, live, path])
  useEffect(() => {
    if (view.current) showStopped(view.current, stoppedAt)
  }, [stoppedAt, path])

  useEffect(() => {
    const v = view.current
    if (!v || !jump || jump.path !== path || shown.current !== path) return
    const line = v.state.doc.line(Math.min(jump.line, v.state.doc.lines))
    const at = Math.min(line.from + jump.col - 1, line.to)
    v.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, {
        y: jump.quiet ? 'nearest' : 'center',
        yMargin: 60,
      }),
    })
    if (!jump.quiet) v.focus()
  }, [jump, path])

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />
}
