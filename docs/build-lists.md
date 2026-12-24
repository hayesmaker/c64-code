# Build lists

To put a program on a cartridge, disk or tape, choose a
[build target](targets.md): it writes the build list for you.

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
- The last line makes what Run starts and Export saves: a `.crt` cartridge, a
  `.d64`, `.d81` or `.tap` if it writes one, or a PRG.
- **Build options** are added to every line.

What the lines make isn't added to the project. Every program is checked as you
type, and only the ones affected by a change are assembled again. The list
stops at the first program with a mistake.

## Outside the editor

Exporting the project adds a `build.sh` that does what the list says with the
real KickAssembler, on Linux and macOS (on Windows, in Git Bash or WSL):

```
KICKASS=/path/to/KickAss.jar ./build.sh
```

Every export writes it again from the list, and importing leaves it out. If the
project has a `build.sh` of its own that stays, and ours is named after the
list, such as `build-game.sh`. There's none if the list has a mistake in it.

## Projects without one

Only the main file is run and saved, but the project's other programs are
checked as well, and their problems listed after its own. A program here is a
source file that no other file imports and that says where its code goes, with
`*=`, `BasicUpstart2` or segments. Mistakes in those don't stop the main one
from running. Renaming changes a name in all of them.

They're assembled with the project's build options. A program that needs a file
made by another one can't be checked this way, and is what a build list is for.

## Cartridges

KickAssembler has no special support for `.crt` files, but its scripts can
write one: a segment with `outBin="game.crt"` holding the header and the chips.
`src/asm/build-list.test.ts` has a small 8K one. A file like that works as the
main file by itself too.

Segments can go past the C64's 64K, unless they're saved as a PRG.

## Debugging

Programs can take turns at the same address. When the C64 stops, the
instruction that's there decides which source line is shown. Breakpoints are
only addresses, so one can also stop in another program that's there at the
time.
