*=$1000
 lda foo
 sta back
.label back = $10
 bne far
 lda #300
 .fill 3, [i,i*$10]
 .fillword 2, i*$101
t: .lohifill 3, i*300
 lda t.lo,x
 lda t.hi,x
 lda zz
 .align 16
far: rts
*=$10 virtual
.zp {
zz: .byte 0
}
.label foo = $fb
