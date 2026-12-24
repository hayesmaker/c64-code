/**
 * The source files that turn a program into a cartridge, a disk or a tape.
 * They're ordinary KickAssembler, to be read and changed: nothing about them
 * is special to this app but the first line that targets.ts adds.
 */

export type CartridgeId =
  'cart8k' | 'cart16k' | 'ocean' | 'magicdesk' | 'gmod2' | 'easyflash'
export type TargetId = 'prg' | CartridgeId | 'd64' | 'd81' | 'tap'

export interface Names {
  /** On the cartridge, disk or tape: capitals. */
  title: string
  /** Of the file made, without its ending. */
  file: string
  /** The program to put on it. */
  prg: string
}

interface Cartridge {
  /** For the first comment. */
  about: string
  /** Its number in .crt files. */
  type: number
  banks: number
  bankNote?: string
  size: 0x2000 | 0x4000
  /** Instructions that show bank A, if it has banks. */
  show?: Array<string>
  /** Instructions that hide the cartridge, if it can be. */
  hide?: Array<string>
  easyFlash?: boolean
  /** Whether banks without anything in them have to be there. */
  whole?: boolean
}

const CARTRIDGES: Record<CartridgeId, Cartridge> = {
  cart8k: {
    about: 'An 8K cartridge, at $8000-$9fff.',
    type: 0,
    banks: 1,
    size: 0x2000,
  },
  cart16k: {
    about: 'A 16K cartridge, at $8000-$bfff. It takes the place of BASIC.',
    type: 0,
    banks: 1,
    size: 0x4000,
  },
  ocean: {
    about:
      'An Ocean cartridge, 512K: 64 banks of 8K, one at a time at $8000-$9fff.',
    type: 5,
    banks: 64,
    size: 0x2000,
    show: ['sta $de00'],
    whole: true,
  },
  magicdesk: {
    about: 'A Magic Desk cartridge: banks of 8K, one at a time at $8000-$9fff.',
    type: 19,
    banks: 16,
    bankNote: '128K. It can be 4, 8, 16, 32 or 64',
    size: 0x2000,
    show: ['sta $de00'],
    hide: ['lda #$80', 'sta $de00'],
    whole: true,
  },
  gmod2: {
    about:
      'A GMod2 cartridge, 512K: 64 banks of 8K, one at a time at $8000-$9fff.',
    type: 60,
    banks: 64,
    size: 0x2000,
    show: ['sta $de00'],
    hide: ['lda #$40', 'sta $de00'],
    whole: true,
  },
  easyflash: {
    about:
      'An EasyFlash cartridge: 64 banks, one at a time at $8000-$9fff. This uses\n// the first 8K of each; there is as much again at $a000-$bfff.',
    type: 32,
    banks: 64,
    size: 0x2000,
    show: ['sta $de00', 'lda #6', 'sta $de02'],
    hide: ['lda #4', 'sta $de02'],
    easyFlash: true,
  },
}

const quote = (s: string) => `"${s.replace(/["\\]/g, '')}"`

const code = (lines: Array<string>) =>
  lines.map((l) => `        ${l}\n`).join('')

/** Lines of a comment showing code. */
const example = (lines: Array<string>) =>
  lines.map((l) => `//     ${l}\n`).join('')

export function cartridgeSource(id: CartridgeId, names: Names): string {
  const c = CARTRIDGES[id]
  const { show, hide, easyFlash: ef } = c
  const size = c.size === 0x4000 ? '$4000' : '$2000'
  return `//
// ${c.about}
// When the C64 is switched on, the code in here copies your program from the
// cartridge to where it belongs in memory, and starts it.

.const TITLE = ${quote(names.title)}
.const PROGRAM = LoadBinary(${quote(names.prg)})
${
  show
    ? `.const BANKS = ${c.banks}${c.bankNote ? `                      // ${c.bankNote}` : ''}

// Files of your own, by the bank they start in. Your program gets at them by
// switching to their bank, and they are at $8000 while $01 is $37:
//
${example(['lda #8', ...show])}//${
        hide
          ? `
// To have the memory that's under there back:
//
${example(hide)}//`
          : ''
      }
.var files = Hashtable()
// .eval files.put(8, LoadBinary("levels.bin"))
`
    : `.const BANKS = 1
.var files = Hashtable()
`
}
// ---------------------------------------------------------------------------

.const BANK_SIZE = ${size}
.const LOADER = $100                    // what the code below may take
.const load = PROGRAM.uget(0) + PROGRAM.uget(1) * 256
.const size = PROGRAM.getSize() - 2
.const start = startOf(load)

.errorif start < 0, "The program needs a BASIC line that starts it, such as BasicUpstart2"
.errorif load < $0400, "The program can't be below $0400: that's used to copy it"
.errorif LOADER + size > BANKS * BANK_SIZE, "The program is " + (LOADER + size - BANKS * BANK_SIZE) + " bytes too big for this cartridge"
${
  hide
    ? ''
    : `// The cartridge can't be switched off. It covers the memory there unless $01
// is $36 or less: a program that goes on past $8000 starts with that, and does
// without BASIC's ROM.
.const PORT = load + size > $8000 ? $36 : $37
${
  c.size === 0x4000
    ? `.errorif load + size > $a000, "On this cartridge a program has to end before $a000. It goes on to $" + toHexString(load + size - 1)
`
    : ''
}`
}
// Where the program's BASIC line starts it, or its first byte without one
.function startOf(load) {
    .var i = $0801 - load + 2
    .if (load > $0801 || i + 7 > PROGRAM.getSize()) {
        .return load
    }
    .if (PROGRAM.uget(i + 4) != $9e) {
        .return -1                      // that isn't SYS
    }
    .var address = 0
    .for (var at = i + 5; at < i + 12 && at < PROGRAM.getSize(); at++) {
        .var digit = PROGRAM.uget(at) - '0'
        .if (digit >= 0 && digit <= 9) {
            .eval address = address * 10 + digit
        }
    }
    .return address
}

.encoding "ascii"
.segmentdef Cartridge [start=0, outBin=${quote(`${names.file}.crt`)}]
.segment Cartridge

        .text "C64 CARTRIDGE   "
        .byte 0, 0, 0, $40, 1, 0
        .byte 0, ${c.type}                    // the kind of cartridge
        .byte ${ef ? '1, 0' : c.size === 0x4000 ? '0, 0' : '0, 1'}                    // EXROM and GAME
        .fill 6, 0
        .fill 32, i < TITLE.size() ? TITLE.charAt(i) : 0

.macro Chip(bank, address, size) {
        .text "CHIP"
        .byte 0, 0, >(size + 16), <(size + 16)
        .byte 0, ${ef ? 2 : 0}, 0, bank
        .byte >address, <address, >size, <size
}

.for (var bank = 0; bank < BANKS; bank++) {
    // Which file is here, and from where in it
    .var data = PROGRAM
    .var from = bank == 0 ? 2 : 2 + bank * BANK_SIZE - LOADER
    .var room = bank == 0 ? BANK_SIZE - LOADER : BANK_SIZE
    .var used = max(0, min(room, data.getSize() - from))
    .for (var first = 1; first <= bank; first++) {
        .if (files.containsKey(first)) {
            .var file = files.get(first)
            .var left = file.getSize() - (bank - first) * BANK_SIZE
            .if (left > 0) {
                .errorif used > 0, "Two files want bank " + bank
                .eval data = file
                .eval from = (bank - first) * BANK_SIZE
                .eval used = min(left, BANK_SIZE)
                .errorif bank == BANKS - 1 && left > BANK_SIZE, "The file in bank " + first + " goes past the last bank"
            }
        }
    }
    .if (${c.whole ? '' : 'used > 0 || '}bank ${c.whole ? '>=' : '=='} 0) {
        Chip(bank, $8000, BANK_SIZE)
        .if (bank == 0) {
            Loader()
        }
        .fill used, data.uget(from + i)
        .fill room - used, $ff
    }
${
  ef
    ? `    .if (bank == 0) {
        Chip(0, $a000, $2000)
        SwitchedOn()
    }
`
    : ''
}}

.macro Loader() {
    .const begin = *
    .pseudopc $8000 {
        .word cold
        .word $febc                     // RESTORE does nothing
        .byte $c3, $c2, $cd, $38, $30   // CBM80: the C64 looks for this

cold:   sei
        ldx #$ff
        txs
        cld
        jsr $fda3                       // what the KERNAL does without us:
        jsr $fd50                       // the chips, memory,
        jsr $fd15                       // vectors
        jsr $ff5b                       // and the screen
        jsr $e453                       // the same for BASIC's part
        jsr $e3bf
        sei
        ldx #0
!:      lda copier,x                    // the rest runs from memory,
        sta $0334,x                     // ${show ? 'as the banks change' : 'where the KERNAL has its tape buffer'}
        inx
        cpx #copierEnd - copier
        bne !-
        jmp $0334
    }
    .label copier = $8000 + * - begin
    .pseudopc $0334 {
        lda #$33                    // the cartridge can be read, and writing
        sta $01                     // goes to memory, under the chips too
        ldx #>size
copy:       cpx #0
        bne page
        ldy #<size                  // the last part of a page
        beq done
        sty limit + 1
page:       ldy #0
from:       lda $8000 + LOADER,y
to:         sta load,y
        iny
limit:      cpy #0
        bne from
        cpx #0
        beq done
        dex
        inc to + 2
        inc from + 2
${
  show
    ? `        lda from + 2
        cmp #>($8000 + BANK_SIZE)
        bne copy
        lda #$80
        sta from + 2
        lda #$37                    // on to the next bank
        sta $01
        inc bank + 1
bank:       lda #0
        ${show[0]}
        lda #$33
        sta $01
`
    : ''
}        jmp copy

done:       lda #${hide ? '$37' : 'PORT'}
        sta $01
${hide ? code(hide) : ''}        cli
        jsr start
        jmp *                       // it's done: leave what it shows
    }
    .label copierEnd = $8000 + * - begin
    .errorif * > begin + LOADER, "This code has to fit in LOADER bytes"
        .fill begin + LOADER - *, $ff
}
${
  ef
    ? `
// An EasyFlash begins with this in place of the KERNAL
.macro SwitchedOn() {
    .const begin = *
    .pseudopc $e000 {
        sei
        ldx #$ff
        txs
        cld
        lda #8
        sta $d016                       // memory needs the VIC to be going
!:      sta $0100,x
        dex
        bne !-
!:      lda code,x
        sta $0200,x
        inx
        cpx #codeEnd - code
        bne !-
        jmp $0200
    }
    .label code = $e000 + * - begin
    .pseudopc $0200 {
        lda #$37
        sta $01
        lda #$2f
        sta $00
        lda #0
        ${show?.join('\n        ')}
        jmp ($8000)
    }
    .label codeEnd = $e000 + * - begin
        .fill begin + $1ffa - *, $ff
        .word $e000, $e000, $e000       // where RESTORE and reset go
}
`
    : ''
}`
}

export function d64Source({ title, file, prg }: Names): string {
  return `//
// A disk for the 1541. The first file is the one that LOAD"*",8,1 loads.
// Names are in capitals, up to 16 letters.

.disk [filename=${quote(`${file}.d64`)}, name=${quote(title.slice(0, 16))}, id="64 2A"] {
    [name=${quote(title.slice(0, 16))}, type="prg", prgFiles=${quote(prg)}],
    // Files of your own, for your program to load:
    // [name="LEVEL 1", type="prg", prgFiles="level1.prg"],
}
`
}

export function d81Source({ title, file, prg }: Names): string {
  return `//
// A disk for the 1581, with room for 790K. The first file is the one that
// LOAD"*",8,1 loads. Names are in capitals, up to 16 letters.

.const TITLE = ${quote(title.slice(0, 16))}
.const ID = "81"

.struct File { name, data }
.var files = List()
.eval files.add(File(${quote(title.slice(0, 16))}, LoadBinary(${quote(prg)})))
// Files of your own, for your program to load:
// .eval files.add(File("LEVEL 1", LoadBinary("level1.prg")))

// ---------------------------------------------------------------------------

// 80 tracks of 40 sectors of 256 bytes; the middle one, 40, is the directory
.const PER_TRACK = 40
.const DIRECTORY = 40
.const ROOM = 79 * PER_TRACK
.errorif files.size() > 37 * 8, "There are too many files"

// Files go in sectors 0, 1, 2 and so on, as if the directory weren't there
.function trackOf(n) {
    .var track = floor(n / PER_TRACK) + 1
    .return track < DIRECTORY ? track : track + 1
}
.function sectorOf(n) {
    .return mod(n, PER_TRACK)
}
.function place(track, sector) {
    .return ((track - 1) * PER_TRACK + sector) * 256
}
.function sectors(data) {
    .return ceil(data.getSize() / 254)
}
.function letter(text, i) {
    .return i < text.size() ? text.charAt(i) : $a0
}

.encoding "ascii"
.segmentdef Disk [start=0, min=0, max=80 * PER_TRACK * 256 - 1, fill, outBin=${quote(`${file}.d81`)}]
.segment Disk

.var n = 0
.var starts = List()
.for (var f = 0; f < files.size(); f++) {
    .var data = files.get(f).data
    .var count = sectors(data)
    .eval starts.add(n)
    .errorif n + count > ROOM, "The files don't fit on the disk"
    .for (var s = 0; s < count; s++) {
        // The first of all, and the first after the directory
        .if (s == 0 || n == (DIRECTORY - 1) * PER_TRACK) {
            * = place(trackOf(n), sectorOf(n)) "File"
        }
        .var left = data.getSize() - s * 254
        .if (left > 254) {
            .byte trackOf(n + 1), sectorOf(n + 1)
        } else {
            .byte 0, left + 1
        }
        .fill 254, i < left ? data.uget(s * 254 + i) : 0
        .eval n = n + 1
    }
}

* = place(DIRECTORY, 0) "Name"
        .byte DIRECTORY, 3, 'D', 0
        .fill 16, letter(TITLE, i)
        .byte $a0, $a0
        .fill 2, letter(ID, i)
        .byte $a0, '3', 'D', $a0, $a0

// Which sectors are free: a bit for each, 40 tracks to a sector
.for (var half = 0; half < 2; half++) {
* = place(DIRECTORY, 1 + half) "Free sectors"
        .byte half == 0 ? DIRECTORY : 0, half == 0 ? 2 : $ff, 'D', $bb
        .fill 2, letter(ID, i)
        .byte $c0
        .fill 9, 0
    .for (var track = half * 40 + 1; track <= half * 40 + 40; track++) {
        .var first = (track < DIRECTORY ? track - 1 : track - 2) * PER_TRACK
        .var taken = max(0, min(PER_TRACK, n - first))
        .if (track == DIRECTORY) {
            .eval taken = 3 + max(1, ceil(files.size() / 8))
        }
        .byte PER_TRACK - taken
        .for (var eight = 0; eight < 40; eight = eight + 8) {
            .byte $ff & ($ff << max(0, min(8, taken - eight)))
        }
    }
}

* = place(DIRECTORY, 3) "Directory"
.for (var f = 0; f < max(8, ceil(files.size() / 8) * 8); f++) {
    .if (mod(f, 8) == 0) {
        .var more = f + 8 < files.size()
        .byte more ? DIRECTORY : 0, more ? 4 + f / 8 : $ff
    } else {
        .byte 0, 0
    }
    .if (f < files.size()) {
        .var file = files.get(f)
        .byte $82, trackOf(starts.get(f)), sectorOf(starts.get(f))
        .fill 16, letter(file.name, i)
        .fill 9, 0
        .word sectors(file.data)
    } else {
        .fill 30, 0
    }
}
`
}

export function tapSource({ title, file, prg }: Names): string {
  return `//
// A tape, as the C64 itself would save it: LOAD (or SHIFT + RUN/STOP) loads
// it, which takes about a minute for every 3K. The name is in capitals.

.const TITLE = ${quote(title.slice(0, 16))}
.const PROGRAM = LoadBinary(${quote(prg)})

// ---------------------------------------------------------------------------

.const load = PROGRAM.uget(0) + PROGRAM.uget(1) * 256
.const size = PROGRAM.getSize() - 2

.encoding "ascii"
.segmentdef Tape [start=0, outBin=${quote(`${file}.tap`)}]
.segment Tape

// A tape is a row of pulses of three lengths. In a .tap file each is a byte,
// and the usual ones happen to be letters: 0 is short, B medium and V long.
// A bit is a pair of pulses, and a byte these 20: VB, eight bits and a parity.
.var BYTES = List()
.for (var b = 0; b < 256; b++) {
    .var pulses = "VB"
    .var odd = 1
    .for (var bit = 0; bit < 8; bit++) {
        .var one = (b >> bit) & 1
        .eval pulses = pulses + (one == 1 ? "B0" : "0B")
        .eval odd = odd ^ one
    }
    .eval BYTES.add(pulses + (odd == 1 ? "B0" : "0B"))
}

// Everything is there twice, in case the tape is worn
.const BEFORE = 27136                   // short pulses, for 10 seconds
.const BETWEEN = 79
.const PAUSE = 4
.function pulsesOf(before, bytes) {
    .return before + 2 * ((9 + bytes + 1) * 20 + 2 + BETWEEN) + PAUSE
}
.const length = pulsesOf(BEFORE, 192) + pulsesOf(6656, size)

        .text "C64-TAPE-RAW"
        .byte 1, 0, 0, 0
        .byte <length, >length, floor(length / $10000), 0

.macro Block(before, data, from, size) {
        .fill before, '0'
    .var check = 0
    .for (var copy = 0; copy < 2; copy++) {
        .for (var count = 9; count > 0; count--) {
            .text BYTES.get(count + (copy == 0 ? $80 : 0))
        }
        .eval check = 0
        .for (var i = 0; i < size; i++) {
            .var byte = data.get(from + i) & $ff
            .eval check = check ^ byte
            .text BYTES.get(byte)
        }
        .text BYTES.get(check)
        .text "V0"
        .fill BETWEEN, '0'
    }
        .byte 0, <300000, >300000, floor(300000 / $10000)   // a third of a second
}

// First a header: 3 for a program that goes where it says, from and to, a name
.var header = List()
.eval header.add(3, <load, >load, <(load + size), >(load + size))
.for (var i = 0; i < 187; i++) {
    .eval header.add(i < TITLE.size() ? TITLE.charAt(i) + 0 : $20)
}
Block(BEFORE, header, 0, 192)
Block(6656, PROGRAM, 2, size)
`
}

export function targetSource(
  id: Exclude<TargetId, 'prg'>,
  names: Names,
): string {
  if (id === 'd64') return d64Source(names)
  if (id === 'd81') return d81Source(names)
  if (id === 'tap') return tapSource(names)
  return cartridgeSource(id, names)
}
