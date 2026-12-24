# C64-Code

A cross-platform C64 assembly editor on the same stack as C64-Pad. The web app
comes first; the ports start once it's right.

## Decisions (agreed 2026-12-22)

| Area          | Decision                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Assembler     | **Our own, in TypeScript**, compatible with KickAssembler and checked byte for byte against it. Works offline and on every port             |
| Main device   | **Desktop with a keyboard**. Usable on a tablet; touch refinements later                                                                    |
| Look          | **C64-Pad family**: paper and desk colours, IBM Plex, C64-blue accent, light and dark, in a denser editor layout                            |
| First version | Projects with several files, autosave, highlighting, import/export, **Run on C64**, **code intelligence**, **C64-Pad assets**, **debugger** |
| Stack         | As C64-Pad: TanStack Start (SPA build), React, Tailwind, shadcn/ui, IndexedDB, Vitest, Playwright. Plus CodeMirror 6 for the editor         |

Choices made along the way, open to change:

- Projects export as a **.zip of ordinary files**, not a format of our own, so
  they work with KickAssembler and Git as they are.
- The project is assembled in a **web worker** shortly after every change.
- A program without a BASIC start line still runs: it gets a `SYS` to its first
  byte, and the C64 panel says so.

## Milestones

1. **Edit, assemble, run** (done): projects, files, editor, problems list,
   memory map, C64 panel, the assembler itself.
2. **Code intelligence** (done): opcode help with cycle counts, go to label,
   find uses, help on names with their value and comment, completion that fits
   the place, renaming a name everywhere it's used, numbers in hex, decimal and binary.
3. **C64-Pad assets** (done): add a `.c64pad` project; its sprites, charsets
   and maps become files the code can use, and update when it's added again.
   See [c64-pad.md](c64-pad.md). Not done: where sprites are placed on maps.
4. **Debugger** (done): breakpoints in the margin, pause, step over, into and
   out, registers, the next instructions, memory, watches. See
   [debugger.md](debugger.md).
5. **Ports**: to be planned when the web version is right.

Projects can make a program, a cartridge, a disk or a tape: see
[targets.md](targets.md). Programs made in several goes, such as cartridges, are explained in
[build-lists.md](build-lists.md).

What's left to do is in [TODO.md](TODO.md); assembler gaps are explained in
[assembler.md](assembler.md).
