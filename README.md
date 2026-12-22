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

## Develop

| Command               | What it does                                       |
| --------------------- | -------------------------------------------------- |
| `npm test`            | Unit tests                                         |
| `npm run test:e2e`    | Browser tests (Playwright)                         |
| `npm run conformance` | Compares our assembler with the real KickAssembler |
| `npm run typecheck`   | TypeScript                                         |
| `npm run lint`        | ESLint                                             |
| `npm run format`      | Prettier, then ESLint's fixes                      |

`conformance` needs Java and `KickAss.jar` (in `../KickAssembler`, or set
`KICKASS`). See [docs/assembler.md](docs/assembler.md).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
