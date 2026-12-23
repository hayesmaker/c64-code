*=$1000
loop2: .for (var i=0;i<2;i++) {
c: lda #i
 sta loop2[1].c+1
}
m: M(3)
 inc m.k
 M(4)
.macro M(x) {
 .label k=*+1
 lda #x
 bne *+2
}
.namespace foo { 
 a: nop
 .label q = $20
}
 lda foo.a
 lda foo.q
q: { r: nop }
 lda q.r
 .pseudopc $4000 { z: jmp z 
 }
 jmp z
 .struct P {x,y}
 .var p = P(1,2)
 .eval p.x = 7
 .byte p.x, p.y
 .enum {aa,bb,cc=9,dd}
 .byte aa,bb,cc
