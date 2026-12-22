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
   the place. Not done: renaming a name everywhere.
3. **C64-Pad assets**: import a `.c64pad` project; its sprites, charsets and
   maps become files the code can use, and update when imported again.
4. **Debugger**: breakpoints in the margin, step, registers, memory view. The
   emulator core already has program, memory and raster breakpoints and
   stepping; c64-ready's player has no methods for them, so we call the core
   directly.
5. **Ports**: to be planned when the web version is right.

Assembler gaps are listed in [assembler.md](assembler.md).
