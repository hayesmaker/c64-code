# The assembler

`src/asm/` is a KickAssembler-compatible assembler with no browser code in it,
so it runs in a worker, in tests, and later in the ports.

| File                                 | Part                                                   |
| ------------------------------------ | ------------------------------------------------------ |
| `lexer.ts`                           | Preprocessor (`#if`, `#import`…) and tokens            |
| `parser.ts`, `ast.ts`                | Syntax tree, with recovery at the next line            |
| `scope.ts`                           | Names, namespaces, label scopes, multi labels          |
| `values.ts`, `library.ts`            | Script values and built-in functions                   |
| `segments.ts`                        | Memory blocks, segments, PRG output                    |
| `assembler.ts`                       | Runs the program, pass after pass, until labels settle |
| `build-list.ts`                      | Several programs in turn, for cartridges               |
| `other-programs.ts`                  | Checks a project's programs besides the main one       |
| `build.ts`, `worker.ts`, `client.ts` | Assembling a project in the background                 |

## Passes

Every pass runs the whole program again, reading labels further down from the
pass before, until nothing moves. A value that rests on a label further down is
marked `late`; instructions using one take the absolute form even if it turns
out to be in the zero page, as in KickAssembler. `.zp { }` lifts that.

What decides how much is assembled has to be known in the first pass, as in
KickAssembler: the conditions of `.if`, `.for`, `.while` and `? :`, how many
bytes `.fill` and `.align` make, the text of `.text`, how much of a file is
imported, and a segment's settings. One that rests on a label further down is
an error. `Early` in `assembler.ts` collects those in the first pass and they
are reported with the last, when it's clear whether the label exists at all.

## Options

**Build options** in the editor takes these, as on KickAssembler's command
line, so they can be copied from a build script. Folders start from the top of
the project.

- `-define NAME`: for `#if NAME`
- `-libdir FOLDER`: another place to look for imported files
- `:NAME=value`: read with `cmdLineVars.get("NAME")`

When a file isn't found but is somewhere else in the project, the problems list
offers to add its folder with `-libdir`.

`-odir` and `-symbolfile` are for [build lists](build-lists.md). Other options
about the files KickAssembler writes are accepted and do nothing.

## Names, for the editor

Each pass notes where every name is defined and used, by the scope rules it
assembles with, so go to label is exact. Code that didn't run, such as a macro
nobody calls, isn't noted: `src/editor/code-index.ts` then goes by the name.

`opcode-help.ts` has what each instruction does and its cycles. Its test times
every one, `brk` apart, on the emulated C64.

## Checking against KickAssembler

`npm run conformance` assembles each program with both and compares the bytes:
the snippets in `src/asm/__fixtures__`, KickAssembler's own examples, and
thrust-c64, tilt-c64, c64-gta, rainbow-islands-c64 and C64-Pad's stubs when they're beside this
repo. `npm run conformance -- --update` saves the results for the snippets, so
`npm test` checks those without Java.

When something assembles differently, add a snippet that shows it.

## Not supported yet

- `LoadPicture`, `createFile`
- `.disk` with a plugin's disk writer
- Plugins and modifiers, apart from `BasicUpstart` (so no crunchers: `.lz`,
  `.dali`…)
- `.modify`, `.filemodify`, `.define`
- `.assert` and `.asserterror` with blocks of code

All of these say so in the problems list. More forgiving than KickAssembler:
several statements on a line without `;`, `++x`, and lists and hashtables that
aren't locked used along with labels further down.
