# Using C64-Pad projects

There are two ways to begin:

- **A new project**: on My Projects, choose Import, then "A C64-Pad project".
  Its `main.asm` imports what you chose and shows some of it when you press Run:
  the map you pick with its charset (or a charset) and up to 8 sprites. `LEFT`
  and `TOP` in it are the part of the map to show. What doesn't fit in the C64's
  memory at the same time is commented out.
- **A project you have**: as below.

Add a `.c64pad` file to an open project with the **Add files** button above
the file list, and choose which sprites, charsets and maps to bring in. Each
becomes a source file with its data beside it, in a folder named after the
C64-Pad project:

| Asset      | Files                                                                                             | Main labels, for one called "Level"                                                   |
| ---------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Sprite set | `level.asm`, `level.bin`                                                                          | `level`, `level_0`…, `level_count`, `level_mc1`, `level_mc2`, `level_0_color`…        |
| Animations | (in the sprite set)                                                                               | `level_walk_frames`, `level_walk_speed`, `level_walk_first`                           |
| Charset    | `level.asm`, `level-chars.bin`, `-colours.bin`; perhaps `-attributes.bin`, `-screen.bin` (bitmap) | `level_chars`, `level_colours`, `level_d021`…, `level_attributes`, `level_attr_solid` |
| Map        | `level.asm`, `level-map.bin`, `-colours.bin`; perhaps `-attributes.bin`, `-screen.bin` (bitmap)   | `level_data`, `level_width`, `level_height`, `level_colours`, `level_attributes`      |

The data and labels are those of C64-Pad's own KickAssembler exports, so its
guides apply here too. Differences:

- Animations have labels here. When an animation's sprites don't follow each
  other there is a `level_walk_frame_0`… for each step instead of `_first`.
- The names of attributes are in the charset's file, not the map's, so both
  can be in one program.
- A map with more than 256 different tiles has `level_lo` and `level_hi`
  instead of `level_data`, as in C64-Pad.

Import the file where its data should go. The comments at its top say how to
use it:

```asm
* = $2000 "Sprites"
#import "my-game/ships.asm"
```

## Looking at them

Open an asset's `.asm` and press **Show on the C64**, or choose that from its
menu in the file list. That runs a program made for the purpose and changes
nothing in the project; Run goes back to yours. The list above the code goes to
another asset, and shows that one at once if you were looking at one. Sets show their first 8
sprites, and the tiles of a bitmap show in the first map that uses them.

**Use in main.asm** makes the main file a program that shows the asset, as when
starting a new project. It asks first if there's code in there other than that.

## Updating

Change something in C64-Pad, export the project, and add the file again. What
has changed is already ticked. An update replaces the files it made and nothing
else, so keep your own code in other files; if one was edited here, it says so
and isn't ticked.

- **Labels stay the same**, even when something is renamed in C64-Pad, so code
  that uses them goes on working.
- When two things would define the same name, the later one gets its kind added
  (`level_map`).
- What was deleted in C64-Pad keeps its files here.
- `c64pad.json` in the folder is what remembers all this. The folder can be
  moved or renamed as long as that file moves with the others.

## Not brought in

The places of sprites put on a map.

## Checking it

`npm run c64pad-conformance` compares the files with those of C64-Pad's own
code (in `../c64-pad`, or set `C64PAD`) and assembles each with KickAssembler.
Give it `.c64pad` files to check those as well.
