*=$1000
.const N = later
.macro M(n) { .if (n > 5) nop }
 M(N)
later: rts
