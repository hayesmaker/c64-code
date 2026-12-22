.segmentdef Code [start=$1000]
.segmentdef Data [startAfter="Code", align=$10]
.file [name="named.prg", segments="Code,Data"]
.segment Code
 lda dat
 jmp *
.segment Data "x"
dat: .byte 1,2
.segment Code
 nop
