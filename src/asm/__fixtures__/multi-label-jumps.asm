*=$1000
!label: nop
 jmp !label-
 jmp !label+
 .fill 300, 0
!label: jsr !label-
{
 jmp !label--
}
