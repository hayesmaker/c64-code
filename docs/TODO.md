# To do

Not started unless it says so. What is finished is in [PLAN.md](PLAN.md).

## Editor

- [ ] Check every program of a project without a [build list](build-lists.md)

## Running

- [ ] Disks (`.d64`)
- [ ] Export a `build.sh` along with a project that has a
      [build list](build-lists.md), so it can be built with KickAssembler outside
      the editor

## Debugger

- [ ] Breakpoints that only stop in their own program, when several take turns
      at an address
- [ ] Change the stack pointer: the core has no way to
- [ ] Watch a range of addresses

## C64-Pad assets

- [ ] Where sprites are placed on maps, as a table (for example, where enemies
      start)

## Assembler

- [ ] `LoadPicture` (needed by two of KickAssembler's own examples)
- [ ] `createFile`
- [ ] Refuse lists and hashtables that aren't locked where KickAssembler does,
      along with labels further down
- [ ] `.disk`
- [ ] Modifiers and plugins, such as crunchers (KabutoCrunch's `.lz`)
- [ ] `.modify`, `.filemodify`, `.define`
- [ ] `.assert` and `.asserterror` with blocks of code

## Later

- [ ] The ports, when the web version is right
- [ ] Touch refinements for tablets
