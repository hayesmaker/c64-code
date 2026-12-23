# To do

Not started unless it says so. What is finished is in [PLAN.md](PLAN.md).

## Editor

- [ ] Rename a label, constant or macro everywhere it's used
- [ ] Check every program of a project without a [build list](build-lists.md)
- [ ] When an import isn't found but the file is elsewhere in the project,
      offer to add its folder to the build options
- [ ] Start a project from a `.c64pad` file on My Projects

## Running

- [ ] Rainbow Islands: split the rounds (`mkrounds.py`) in the build list too,
      so changes to them show without `build.sh`; and the level select
      cartridge
- [ ] Disks (`.d64`)

## Debugger

- [ ] Stop when a memory address is read or changed
- [ ] Breakpoints that only stop in their own program, when several take turns
      at an address
- [ ] Change registers and memory while stopped

## C64-Pad assets

- [ ] Where sprites are placed on maps, as a table (for example, where enemies
      start)

## Assembler

- [ ] `LoadPicture` (needed by two of KickAssembler's own examples)
- [ ] `createFile`
- [ ] `.disk`
- [ ] Modifiers and plugins, such as crunchers (KabutoCrunch's `.lz`)
- [ ] `.modify`, `.filemodify`, `.define`
- [ ] `.assert` and `.asserterror` with blocks of code

## Later

- [ ] The ports, when the web version is right
- [ ] Touch refinements for tablets
