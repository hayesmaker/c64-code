*=$1000
// What decides how much is assembled may use anything above, in any way
start: nop
.if (start == $1000) nop
.for (var i=0; i<start-$ffd; i++) { m: inx
 .if (m > $1003) dex }
runs: .for (var i=0; i<2; i++) { m: iny }
.if (runs[1].m > runs[0].m) dey
.fill *-start, 1
// Not looked at, so it can be further down
.if (true || later > 0) nop
.if (false && later > 0) nop
// Used for bytes, not for how many
.for (var i=0; i<2; i++) lda #<later+i
.fill 2, >later+i
.byte "abc".charAt(later-end), List().add(4,5).get(later-end+1)
.var list = List().add(later)
.for (var i=0; i<list.size(); i++) .byte <list.get(i)
.pseudocommand p a { .if (a.getType() == AT_ABSOLUTE) jmp a }
 p later
.asserterror "a condition", later > 5 ? 1 : 2
end:
later: rts
