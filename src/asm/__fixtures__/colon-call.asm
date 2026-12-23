// A macro call with a colon, after a line that ends in a name
.macro twice() {
    nop
    nop
}
* = $1000
start:
    lda start
    :twice()
    bne start      // a comment
    // and another
    :twice()
    lda value: #$05     // but this is a label
    sta value
    rts
