*=$1000
 .print "" + LDA_IMM + " " + asmCommandSize(LDA_ABS)+ " "+ RTS+" "+JMP_IND+" "+BNE_REL
 nop #3
 nop $10
 lax ($10),y
 sbx #3
 slo $1000,y
 .byte round(127.5), ceil(1.2), floor(-1.2), signum(-3), pow(2,3), 5>3 ? 1 : 0
 .word $12345
 .dword $12345678, -1
 .text "a"+5
 .byte "ab".size(), "ab".charAt(1)
 .print "ff".asNumber(16)
 .print toHexString(10,4)+" "+toHexString($ABCD)
 .print Vector(1,2,3)
