*=$1000
.function f(x) { 
  .var s = 0
  .for (var i=0;i<x;i++) .eval s += i
  .return s }
.var i = 3
.byte f(5), i, i++, i
.while (i < 9) { .byte i
 .eval i = i + 2 }
.pseudocommand mov a : b { lda a
 sta b
}
 mov #1 : $20
 mov $20,x : ($30),y
 mov #<fwd : fwd
fwd: 
.const l = List().add(5,6,7)
.byte l.get(1), l.size()
.const h = Hashtable().put("k",9)
.byte h.get("k"), h.containsKey("z") ? 1 : 2
.fill 4, l.get(mod(i,3))
{
 .label @glob = $44
}
 lda glob
.macro foo() { rts }
 foo()
 :foo()
 .if (false) { bogus: nop } else { nop }
