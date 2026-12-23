*=$1000
 bne far
 .fill 200,0
far: nop
 lda ($1234),y
 sta #3
