#import "part.sym"
.encoding "ascii"
.segmentdef Crt [start=0, outBin="game.crt"]
.segmentdef Rom [start=$8000, max=$9fff]
.segment Crt
.text "C64 CARTRIDGE   "
.byte 0,0,0,$40, 1,0, 0,0, 0,1, 0,0,0,0,0,0
.text "TEST"
.fill 28, 0
.text "CHIP"
.byte 0,0,$20,$10, 0,0, 0,0, $80,0, $20,0
.segmentout [segments="Rom"]
.segment Rom
  .word cold, cold
  .byte $c3, $c2, $cd, $38, $30
cold: ldx #0
!: lda part,x
  sta start,x
  inx
  cpx #partEnd - part
  bne !-
  jmp start
part: .import c64 "part.prg"
partEnd: .fill $a000 - *, $ff
