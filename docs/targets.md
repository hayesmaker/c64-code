# Build targets

What a project makes. Choose one when you start a project, or later with the
**Target** button. Your program is the same for all of them: a target only puts
it on something, so you can change your mind at any time.

| Target          | File   | Run on the C64 here              | Limits                               |
| --------------- | ------ | -------------------------------- | ------------------------------------ |
| Program         | `.prg` | Yes                              |                                      |
| EasyFlash       | `.crt` | Yes                              | 1 MB; this uses half                 |
| Ocean 512K      | `.crt` | Yes                              | 512K                                 |
| Magic Desk      | `.crt` | Yes                              | 32K to 512K                          |
| GMod2           | `.crt` | Yes                              | 512K                                 |
| 8K cartridge    | `.crt` | Yes                              | 7.7K                                 |
| 16K cartridge   | `.crt` | Yes                              | 15.7K, ends before `$a000`, no BASIC |
| Disk (1541)     | `.d64` | Yes, with the disk in drive 8    | 170K                                 |
| Big disk (1581) | `.d81` | The first program only, no drive | 790K                                 |
| Tape            | `.tap` | The program only, no tape        | About a minute for every 3K          |

## What it adds

All but Program add two files at the top of the project:

- a **source file**, such as `ocean.asm`, that makes the cartridge, disk or
  tape. It's ordinary KickAssembler: read it, change it.
- a **[build list](build-lists.md)**, such as `ocean.build`, that assembles your
  program and then that. It becomes the main file.

So the project builds outside the app too, with the `build.sh` in its export.

Changing target removes them again, unless you've changed them. Those stay, and
are used again when you go back to that target. (Their first line has a checksum
of the rest, which is how the app can tell.)

If your project has a build list of its own, it's left as it is. Make it the main
file again to go back to it.

## The program

It needs a BASIC line that starts it, such as `BasicUpstart2(start)`, unless it
starts at its first byte. On a disk or a tape it always needs one, or whoever
loads it has to type `SYS`.

## Cartridges

When the C64 is switched on, the cartridge copies your program to where it
belongs and starts it, after setting the C64 up the way it is for `RUN`. Nothing
in the program has to know. It can fill memory from `$0400` to the top, also
under the ROMs and the chips.

Ocean, 8K and 16K cartridges can't be switched off. They cover the memory at
`$8000` while `$01` is `$37`, so a program that goes on past there is started
with `$36`. It can't use BASIC's ROM, and has to keep `$01` at `$36` or less but
for when it reads the cartridge. A 16K one still covers `$a000` then, so the
program has to end before that.

The kinds with banks have room for files of your own. Say in which bank, in the
target's source file:

```
.eval files.put(8, LoadBinary("levels.bin"))
```

A file can take several banks. The comments there show how your program switches
to one, which is different for each kind. The files are then at `$8000`.

## Disks

`d64.asm` uses KickAssembler's `.disk`. Add a line for each file your program
loads. To make them in the project as well, add their source to the build list,
before the last line.

Run puts the disk in drive 8 and starts its first program straight away, without
the wait to load it. When your program loads more from the disk, that takes as
long as on a real 1541. `$ba` holds the drive's number, as after a `LOAD`.

The `.d81` has a small disk maker in its source file, as KickAssembler has none.

## Tapes

As the C64 saves them itself, so that `LOAD` finds them: everything twice, and
slowly. There's no fast loader.

## How they were checked

- Every target gives the same bytes from KickAssembler as from our assembler
  (`npm run conformance`), and 120 disks with random files gave the same `.d64`.
- The cartridges are started in the emulator by the tests, and the `.d64` was
  loaded with the emulated 1541's own `LOAD`.
- The `.d81` was read back with another program, and the `.tap` was loaded with
  the C64's own ROM code. Neither has been tried on a real C64, or in VICE.
