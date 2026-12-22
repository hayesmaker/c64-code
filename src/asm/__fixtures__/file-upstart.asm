.file [name="named.prg", type="bin", segments="C"]
.segment C [start=$8000, modify="BasicUpstart", _start=$8000]
 inc $d020
 .break
 jmp *-3
