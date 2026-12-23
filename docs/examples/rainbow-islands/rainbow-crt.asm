// The cartridge: an EasyFlash .crt from the boot code and flash.bin.

.encoding "ascii"
.segmentdef Crt [start=0, max=$1fffff, outBin="rainbow_islands.crt"]
.segment Crt

.macro Big16(n) { .byte >n, <n }

// One 8K chip: address is $8000 (ROML) or $a000 (ROMH)
.macro Chip(bank, address) {
    .text "CHIP"
    .byte 0, 0
    Big16($2010)                        // the chip's size, with this header
    Big16(2)                            // flash
    Big16(bank)
    Big16(address)
    Big16($2000)
}

.text "C64 CARTRIDGE   "
.byte 0, 0, 0, $40
.byte 1, 0
.byte 0, 32                             // EasyFlash
.byte 1, 0                              // starts in Ultimax mode
.fill 6, 0
.text "EasyFlash"
.fill 32 - 9, 0

Chip(0, $a000)
.import binary "boot.bin"

.const SIZE = LoadBinary("flash.bin").getSize()
.for (var at = 0; at < SIZE; at = at + $2000) {
    .var length = min($2000, SIZE - at)
    Chip(1 + floor(at / $4000), mod(at, $4000) == 0 ? $8000 : $a000)
    .import binary "flash.bin", at, length
    .fill $2000 - length, $ff
}

#if MOD
// The items' graphics, at their own address in bank 63
.const ITEMS = LoadBinary("IG.prg")
.const ITEMS_AT = ITEMS.uget(0) + 256 * ITEMS.uget(1) - $8000
Chip(63, $8000)
.fill ITEMS_AT, $ff
.import binary "IG.prg", 2
.fill $2000 - ITEMS_AT - (ITEMS.getSize() - 2), $ff
#endif
