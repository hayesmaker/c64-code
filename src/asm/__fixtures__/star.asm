*=$1000
 .byte 1, <*, <*, 2
 .word *, *
 .fill 4, <*
 .fillword 2, *
 .text "a" + (* & $ff)
 jmp *
 lda #<*
t: .lohifill 2, *
.for (var i = 0; i < 2; i++) .byte <*
.enum {a = 5, b, c = 7, d}
 .byte a, b, c, d
