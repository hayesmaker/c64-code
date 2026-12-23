.const zp = $fb
.label ptr = $fc
.label far = ptr + 1
*=$1000
 lda zp
 lda zp+1,x
 ldx ptr,y
 sta (ptr),y
 lda (ptr,x)
 lda far
 lda late
 lda late+1,x
 lda $ff+1
 lda $ff,y
 lda -1+2
 .label late = $30
 lda late
.macro M(a) { lda a }
 M($10)
 M(later)
.label later = $11
 M(later)
.var v = afterwards
 lda v
.label afterwards = $12
