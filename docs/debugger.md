# The debugger

`src/debug/` drives c64-ready's emulator core. Its player has no methods for
this, so `emulator-panel.tsx` reaches the core (the WASM exports) through the
player's private `emulator`.

| File              | Part                                                  |
| ----------------- | ----------------------------------------------------- |
| `machine.ts`      | Pause, steps, breakpoints. Tested on the headless C64 |
| `sound-guard.ts`  | Keeps sound from running the program (see below)      |
| `source-map.ts`   | Source line ↔ address, from the build's `lines`       |
| `disassemble.ts`  | The next instructions, wherever the program is        |
| `debug-panel.tsx` | Registers, instructions, memory                       |

The margin and the highlighted line are in `src/editor/breakpoints.ts`.

## What to know about the core

- **Reading sound runs the program.** `sid_getAudioBuffer` runs the CPU until
  the buffer is full, even when it's stopped and past any breakpoint.
  `guardSound` gives silence while stopped, and otherwise runs the missing time
  with `debugger_update` first, which does heed breakpoints.
- A breakpoint stops _before_ its instruction. Playing on from one works.
- `debugger_step` runs one whole instruction. If an interrupt comes in, it ends
  up at the handler; `Machine` runs that to its end unless it has a breakpoint.
- `debugger_pause` can stop halfway through an instruction: one
  `debugger_update` finishes it.
- c64-ready's headless `stepAndCapture` carries on after a breakpoint, so tests
  drive the core directly.

## Choices

- A breakpoint on a line without an instruction goes to the next one that has
  one. In a macro, it stops every time the macro was used.
- `.break` in the source stops there too.
- After an edit the running program no longer matches the source. The panel
  says so, and new breakpoints wait for the next run.
- Breakpoints are kept on the device, not in the project's .zip.
