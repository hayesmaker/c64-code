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
| `access.ts`       | What an instruction reads and writes                  |
| `debug-panel.tsx` | Registers, instructions, memory                       |
| `watch-list.tsx`  | What to stop for (see below)                          |

The margin and the highlighted line are in `src/editor/breakpoints.ts`.

## What to know about the core

- **Reading sound runs the program.** `sid_getAudioBuffer` runs the CPU until
  the next buffer is full, even when it's stopped and past any breakpoint.
  `guardSound` gives silence while stopped, and otherwise runs the missing time
  with `debugger_update` first, which does heed breakpoints. The core has three
  buffers in a ring, so when nobody has read for a while (as at the start)
  there's no telling how full the next one is: `guardSound` then starts again
  on empty ones, by setting the sample rate.
- `debugger_update` runs whole milliseconds, 40 at the most.
- `breakpoints_memoryAdd(address, how, value)` compares what's in memory after
  each instruction: equal (0), different (1), less (2), greater (3). It knows
  nothing of reads and writes. Removing one takes the same three values.
- Every stop costs about 8 µs, `debugger_step` too. A second of single steps
  takes two or more.
- A breakpoint stops _before_ its instruction. Playing on from one works.
- `debugger_step` runs one whole instruction. If an interrupt comes in, it ends
  up at the handler; `Machine` runs that to its end unless it has a breakpoint.
- `debugger_pause` can stop halfway through an instruction: one
  `debugger_update` finishes it.
- c64-ready's headless `stepAndCapture` carries on after a breakpoint, so tests
  drive the core directly.

## Watches

"Stop when" in the panel stops for an address or a name:

- **changes**: the core compares, at full speed, and stops just after the
  instruction that did it. ROM or a chip coming into view isn't a change, but a
  change to RAM under ROM only shows once the CPU can see it.
- **is written**, also with the same value, and **is read**: `Machine` runs one
  instruction at a time and works out what each is about to do (`access.ts`),
  so it stops just before. That's slower than a real C64, and without sound.
  The stack counts; interrupts pushing to it don't.

They're off until BASIC gets to RUN, or a cartridge has been put in: starting
up changes memory all over the place. Like breakpoints, they're kept on the
device, by name, so they follow a label that moves.

## Changing things

While it's stopped, registers, flags and bytes of memory can be clicked and
changed. Memory is written as the CPU would: to the chips where they are, and
to the RAM under ROM. The core has no way to set the stack pointer.

## Choices

- A breakpoint on a line without an instruction goes to the next one that has
  one. In a macro, it stops every time the macro was used.
- `.break` in the source stops there too.
- After an edit the running program no longer matches the source. The panel
  says so, and new breakpoints wait for the next run.
- Breakpoints are kept on the device, not in the project's .zip.
