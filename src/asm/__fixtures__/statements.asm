*=$1000 "Main"
.var n = 0
.while (n < 3) { .eval n++
 .if (n == 2) { inx } else iny
}
.for (var a = 0, var b = 10; a < 3; a++, b--) .byte a, b
.for (var y = 0; y < 2; y++) {
  .for (var x = 0; x < 2; x++) {
    .byte x, y }}
{
  .var n = 9
  .byte n
}
.byte n
.enum { zero, one, five = 5, six }
.byte zero, one, five, six
.assert "same", 1 + 1, 2
.errorif n == 4, "never"
.memblock "Next"
 nop
 .pseudopc $c000 {
here: jmp here
 .byte >*, <*
 }
 jmp here
 .align $20
 .byte 1
.macro Unroll(count) {
  .for (var i = 0; i < count; i++) { sta $0400 + i * 40, x }
}
 Unroll(3)
.function fact(n) { .if (n < 2) .return 1
  .return n * fact(n - 1) }
 .word fact(6)
 .cpu _65c02
 bra *+2
 stz $10
 lda ($10)
 .cpu _6502
 sax $10
 lda.a $0010
 lda.zp later
 *=$20 virtual
later: .byte 0
