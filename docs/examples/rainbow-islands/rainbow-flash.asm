// What goes in the cartridge's flash from bank 1 on, as tools/mkcart.py lays
// it out: the loader, a directory, and every file one after another.
// With MOD, it also does what mkroom.py (the door) and k_append.py do to the
// islands' K files.

.encoding "ascii"
.segmentdef Flash [start=0, max=$fffff, outBin="flash.bin"]
.segment Flash

.const DIR = $057f                      // the directory, after the loader
.const K_LOAD = $9800

// ---------------------------------------------------------------- the files

.struct File { name, file, isK }
.var files = List()
.eval files.add(File("BOOTEF", "BOOTEF", false))
.eval files.add(File("@", "at", false))
.eval files.add(File("A", "A", false))
.eval files.add(File("B", "B", false))
.eval files.add(File("C", "C", false))
.eval files.add(File("D", "D", false))
.for (var i = 0; i < 7; i++) {
    .var island = "ABCDEFG".substring(i, i + 1)
#if !MOD
    .eval files.add(File(island + "J", island + "J", false))
#endif
    .eval files.add(File(island + "K", island + "K", true))
}
.eval files.add(File("HJ", "HJ", false))
.eval files.add(File("$", "dollar", false))

#if MOD
.for (var i = 0; i < 7; i++)            // the rounds, then their charsets
    .for (var r = 1; r <= 4; r++)
        .eval files.add(File("ABCDEFG".substring(i, i + 1) + r, "ABCDEFG".substring(i, i + 1) + r, false))
.for (var i = 0; i < 7; i++)
    .for (var r = 5; r <= 8; r++)
        .eval files.add(File("ABCDEFG".substring(i, i + 1) + r, "ABCDEFG".substring(i, i + 1) + r, false))
.eval files.add(File("ZF", "FE", false))
.eval files.add(File("ZT", "FT", false))
.eval files.add(File("ZR", "ZR", false))
.eval files.add(File("ZB", "ZB", false))
.eval files.add(File("SR", "SR", false))
.eval files.add(File("ZM", "ZM", false))

#import "game.sym"
.const K_SPRITES = k_sprites            // code at the end of every K file, from A
.const K_END = k_sprites_end
.const A_LOAD = $0800

// Where sprite $A1 is in a K file: the door goes there
.function sprite(k) {
    .return 2 + k.uget(2 + $846) + 256 * k.uget(2 + $886) - K_LOAD
}
.const DOOR = sprite(LoadBinary("EK.prg"))
.const A_DOOR = K_LOAD - A_LOAD + sprite(LoadBinary("AK.prg"))
#endif

// ---------------------------------------------------------------- the sizes

.var sizes = List()
.var loads = List()
.for (var i = 0; i < files.size(); i++) {
    .var data = LoadBinary(files.get(i).file + ".prg")
    .var size = data.getSize() - 2
#if MOD
    .if (files.get(i).isK) .eval size = K_END - K_LOAD
#endif
    .eval sizes.add(size)
    .eval loads.add(data.uget(0) + 256 * data.uget(1))
}

// ---------------------------------------------------------------- the flash

.import binary "loader.bin"
.errorif * != DIR, "the loader isn't the size it was"

.var at = DIR + 24 * files.size() + 1
.for (var i = 0; i < files.size(); i++) {
    .var name = files.get(i).name
    .text name
    .byte 0
    .fill 15 - name.size(), $ff
    .byte floor(at / $4000), 0
    .word $8000 + mod(at, $4000), loads.get(i), sizes.get(i)
    .eval at = at + sizes.get(i)
}
.byte 0

.for (var i = 0; i < files.size(); i++) {
    .var file = files.get(i).file + ".prg"
#if MOD
    .var size = LoadBinary(file).getSize()
    .if (files.get(i).isK) {
        .var door = sprite(LoadBinary(file))
        .var end = min(size, 2 + K_SPRITES - K_LOAD)
        .import binary file, 2, door - 2
        .import binary "EK.prg", DOOR, 63
        .import binary file, door + 63, end - door - 63
        .fill 2 + K_SPRITES - K_LOAD - end, $bc
        .import binary "A.prg", 2 + K_SPRITES - A_LOAD, K_END - K_SPRITES
    } else .if (file == "A.prg") {
        .import binary file, 2, A_DOOR - 2
        .import binary "EK.prg", DOOR, 63
        .import binary file, A_DOOR + 63
    } else {
        .import binary file, 2
    }
#else
    .import binary file, 2
#endif
}
