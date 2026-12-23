import { RangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutter } from '@codemirror/view'
import type { EditorState, Extension } from '@codemirror/state'

class Mark extends GutterMarker {
  // Text typed at the start of a line pushes its breakpoint along.
  startSide = 1
  constructor(readonly live: boolean) {
    super()
  }
  eq(other: Mark) {
    return other.live === this.live
  }
  toDOM() {
    const e = document.createElement('span')
    e.className = this.live ? 'cm-breakpoint' : 'cm-breakpoint cm-idle'
    e.title = this.live
      ? 'Breakpoint'
      : 'There is no instruction on this line, so nothing stops here'
    return e
  }
}
const spacer = new Mark(true)

const setMarks = StateEffect.define<{
  lines: Array<number>
  live: (line: number) => boolean
}>()
const setStopped = StateEffect.define<number | null>()

const marks = StateField.define<RangeSet<Mark>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let set = value.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue
      const { doc } = tr.state
      set = RangeSet.of(
        e.value.lines
          .filter((l) => l <= doc.lines)
          .map((l) => new Mark(e.value.live(l)).range(doc.line(l).from)),
        true,
      )
    }
    return set
  },
})

const stopped = StateField.define<RangeSet<Decoration>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let set = value.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setStopped)) continue
      const line = e.value
      set =
        line === null || line > tr.state.doc.lines
          ? Decoration.none
          : Decoration.set([
              Decoration.line({
                class: 'cm-stopped',
                attributes: { 'aria-current': 'step' },
              }).range(tr.state.doc.line(line).from),
            ])
    }
    return set
  },
  provide: (f) => EditorView.decorations.from(f),
})

/** Lines with a breakpoint, which move as the text is edited. */
export function breakpointLines(state: EditorState): Array<number> {
  const lines = new Set<number>()
  const cursor = state.field(marks).iter()
  for (; cursor.value; cursor.next())
    lines.add(state.doc.lineAt(cursor.from).number)
  return [...lines].sort((a, b) => a - b)
}

export function showBreakpoints(
  view: EditorView,
  lines: Array<number>,
  live: (line: number) => boolean,
) {
  view.dispatch({ effects: setMarks.of({ lines, live }) })
}

/** Highlight the line the C64 has stopped at. */
export function showStopped(view: EditorView, line: number | null) {
  view.dispatch({ effects: setStopped.of(line) })
}

export function breakpointGutter(
  onToggle: (line: number) => void,
  onMove: (lines: Array<number>) => void,
): Extension {
  return [
    marks,
    stopped,
    gutter({
      class: 'cm-breakpoints',
      renderEmptyElements: true,
      markers: (view) => view.state.field(marks),
      initialSpacer: () => spacer,
      domEventHandlers: {
        mousedown: (view, block, event) => {
          if ((event as MouseEvent).button !== 0) return false
          onToggle(view.state.doc.lineAt(block.from).number)
          event.preventDefault()
          return true
        },
      },
    }),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return
      const now = breakpointLines(u.state)
      if (now.join() !== breakpointLines(u.startState).join()) onMove(now)
    }),
    EditorView.theme({
      '.cm-breakpoints': { width: '18px', cursor: 'pointer' },
      '.cm-breakpoints .cm-gutterElement': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      '.cm-breakpoints .cm-gutterElement:empty:hover::before, .cm-breakpoint': {
        content: '""',
        width: '10px',
        height: '10px',
        borderRadius: '50%',
        backgroundColor: 'var(--destructive)',
      },
      '.cm-breakpoints .cm-gutterElement:empty:hover::before': {
        opacity: '0.35',
      },
      '.cm-breakpoint.cm-idle': {
        backgroundColor: 'transparent',
        border: '2px solid var(--data-zero)',
      },
      '.cm-stopped, .cm-stopped.cm-activeLine': {
        backgroundColor: 'var(--warn)',
        boxShadow: 'inset 3px 0 var(--warn-foreground)',
      },
    }),
  ]
}
