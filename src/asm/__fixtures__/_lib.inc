#importonce
.filenamespace Lib
.const HIDDEN = 5
.function @twice(n) { .return help(n) + n }
.function help(n) { .return n }
.macro @Border(c) {
  lda #c
colour: sta $d020
}
.pseudocommand @store src : tar {
  lda src
  sta tar
}
entry: lda #HIDDEN
  rts
