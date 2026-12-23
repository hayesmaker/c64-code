# C64-Code

A Commodore 64 assembly editor for the browser: write KickAssembler source,
see mistakes as you type, and run the program on a built-in C64
([c64-ready](https://github.com/hayesmaker/c64-ready)) beside the code. It is
the companion to [C64-Pad](https://github.com/hayesmaker/c64-pad) and works
offline: the assembler is part of the app.

**Early days.** The web app comes first, then the other platforms. See
[docs/PLAN.md](docs/PLAN.md) for what's done and what's next.

## Run it

You need [Node.js](https://nodejs.org/) (version 24 is what CI uses).

```bash
npm install
npm run dev
```

Open <http://localhost:3001>, make a project and press **Run** (Ctrl+Enter).
**Import** brings in an existing folder of source.

A project can make a program, a cartridge (EasyFlash, Ocean and others), a disk
(`.d64`, `.d81`) or a tape: choose its **target** when you make it, or later. See
[docs/targets.md](docs/targets.md).

To use sprites, charsets and maps from C64-Pad, import its `.c64pad` file on My
Projects or add it to a project: see [docs/c64-pad.md](docs/c64-pad.md).

In the editor:

| Keys                       | What they do                                     |
| -------------------------- | ------------------------------------------------ |
| Ctrl+Enter                 | Run                                              |
| F12 or Ctrl+click          | Go to where a name is defined (or imported file) |
| Shift+F12                  | Find a name's uses                               |
| F2                         | Rename it everywhere                             |
| F4                         | Switch a number: hex, decimal, binary            |
| Alt+Left (Ctrl+- on a Mac) | Back                                             |
| F1, or point at a word     | Help on an instruction, name or number           |
| F9, or click the margin    | Breakpoint on or off                             |
| F5                         | Run; then pause and continue                     |
| F10 / F11 / Shift+F11      | When stopped: step over, into, out               |

## Develop

| Command                      | What it does                                       |
| ---------------------------- | -------------------------------------------------- |
| `npm test`                   | Unit tests                                         |
| `npm run test:e2e`           | Browser tests (Playwright)                         |
| `npm run conformance`        | Compares our assembler with the real KickAssembler |
| `npm run c64pad-conformance` | Compares our C64-Pad files with C64-Pad's exports  |
| `npm run typecheck`          | TypeScript                                         |
| `npm run lint`               | ESLint                                             |
| `npm run format`             | Prettier, then ESLint's fixes                      |

`conformance` needs Java and `KickAss.jar` (in `../KickAssembler`, or set
`KICKASS`). See [docs/assembler.md](docs/assembler.md).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
