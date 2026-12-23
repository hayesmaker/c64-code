*=$1000
.const a = 5
 lda #a
 sta $d020
 .if (a==5) { inc $d020 } else { dec $d020 }
 .if (a==5)
   nop
 .if (a==4) nop
 else clc
 ldx tmp:#5
 stx tmp
 lda $1234,y
 lda $12,y
 stx $12,y
 lda.abs $12
 lda ($10),y
 lda (2+3)*4
 lda [$1234]
 jmp ($1234)
 jmp $10
