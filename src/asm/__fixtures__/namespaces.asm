*=$1000
.const x = 1
.namespace one {
  .const x = 2
  .label where = $c000
  .function get() { .return x }
  .macro Put() { .byte x }
  .namespace two { .label deep = $d000
    .byte x, get(), @x }
  Put()
}
.namespace one { .byte get()
 .label more = $20 }
 .byte x
 sta one.where
 sta one.two.deep
 lda one.more
 jmp inner.loop
inner: { .label k = *+1
loop: lda #0
 jmp loop
 { loop: jmp loop }
}
 inc inner.k
 .label rec = $4000 { .label off = $4010 }
 lda rec
 lda rec.off
 .print getNamespace()
