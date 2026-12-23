*=$1000
!:
{
 jmp !-
 jmp !+
}
!:
 nop
.for(var i=0;i<2;i++) {
 bne !+
}
!:
 bne !++
!: nop
!x: nop
!: bne !x-
