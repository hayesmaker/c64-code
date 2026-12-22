*=$1000
.byte ~1, 5^1, $10>>1+1
.text "aA@[1z"
.byte 'a','A','a'+1
.encoding "petscii_mixed"
.text "aA@[1z"
.encoding "petscii_upper"
.text "aA@[1z"
.encoding "screencode_upper"
.text "aA@[1z"
.encoding "ascii"
.text "aA@[1z"
.byte 'a'
