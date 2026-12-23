# Build lists

For programs made in several goes, such as a game on a cartridge. A build list
is a text file ending in `.build`. Make it the project's main file, and Run
does what it says:

```
// Lines starting with // or # are comments
src/levels/*.asm -odir build
src/game.asm -odir build -symbolfile
cartridge.asm -libdir build
```

- Each line is a source file and options, as on KickAssembler's command line.
  `*` and `?` stand for any characters within a folder.
- All files and folders are named from the top of the project.
- Lines can use what earlier lines made, and get that rather than an older
  copy in the project. `-odir` is the folder it goes in, otherwise it's next to
  the source file. `-symbolfile` also makes a `.sym` file of the labels, to
  `#import`.
- The last line makes what Run starts and Export saves: a `.crt` cartridge if
  it writes one, or a PRG.
- **Build options** are added to every line.

What the lines make isn't added to the project. Every program is checked as you
type, and only the ones affected by a change are assembled again. The list
stops at the first program with a mistake.

## Cartridges

KickAssembler has no special support for `.crt` files, but its scripts can
write one: a segment with `outBin="game.crt"` holding the header and the chips.
`src/asm/build-list.test.ts` has a small 8K one, and
[rainbow-crt.asm](examples/rainbow-islands/rainbow-crt.asm) an EasyFlash one.
A file like that works as the main file by itself too.

Segments can go past the C64's 64K, unless they're saved as a PRG.

## Rainbow Islands

[examples/rainbow-islands](examples/rainbow-islands) builds both cartridges of
rainbow-islands-c64:

1. Run the repo's `build.sh` once and import the whole folder.
2. Use "Add files" for the five files of the example, so they're at the top.
3. Make `mod.build` or `original.build` the main file, and clear the build
   options.

`rainbow-flash.asm` does the work of `mkcart.py`, `mkroom.py`'s door and
`k_append.py`. The rounds and their charsets (`mkrounds.py`), the island map's
picture and music, and the secret room's map still come from the last
`build.sh`: after changing those, run it again and import again.
The level select cartridge isn't covered.

`npm run conformance` runs both lists with KickAssembler as well and compares
the cartridges.

## Debugging

Programs can take turns at the same address. When the C64 stops, the
instruction that's there decides which source line is shown. Breakpoints are
only addresses, so one can also stop in another program that's there at the
time.
