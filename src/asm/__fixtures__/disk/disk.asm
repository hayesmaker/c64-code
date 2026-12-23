// Files of every sort, over more than one sector of the directory
.disk [filename="%o.d64", name="A disk", id="12 2A"] {
    [name="MAIN", type="prg", segments="Main"],
    [name="----------------", type="rel"],
    [name="NOTES", type="seq<", segments="Notes", interleave=4],
    [name="HIDDEN", type="prg", hide, segments="Notes"],
    [name="BARE", type="prg", noStartAddr, segments="Notes"],
    [name="ONE", type="usr", segments="Main"],
    [name="TWO", type="del", segments="Main"],
    [name="THREE", segments="Main"],
    [name="FOUR WITH A NAME THAT IS TOO LONG", segments="Notes"],
    [name="FIVE", segments="Main,Notes"],
}
.disk [filename="full.d64", format="speeddos", dontSplitFilesOverDir, interleave=7] {
    [name="A", segments="Large"],
    [name="B", segments="Large"],
    [name="C", segments="Notes"],
}
.segmentdef Main [start=$0801]
.segmentdef Notes [start=$2000]
.segmentdef Large [start=$1000]
.segment Main
    BasicUpstart2(start)
start:
    inc $d020
    jmp start
.segment Notes
    .fill 700, i
.segment Large
    .fill 50000, i * 7
