*=$1000
.pseudopc later { at: nop }
.if (at > 5) nop
later: rts
