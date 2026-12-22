.segmentdef A [start=$1000, min=$1000, max=$100f, fill, fillByte=$ee]
.segmentdef B [start=$2000]
.file [name="ab.prg", segments="A,B"]
.segment B
 lda x
.segment A
x: .byte 1
.segment Default
 .segmentout [segments="A"]
 .byte $77
