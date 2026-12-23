#define DEBUG
#import "_lib.inc"
#import "_lib.inc"
#importif !DEBUG "missing.asm"
*=$1000
 jsr Lib.entry
 lda #twice(4)
b: Border(RED)
 inc b.colour+1
 store #1 : $20
 store $1234,x : ($20),y
#if DEBUG && !RELEASE
 nop
 #if RELEASE
 this is not code
 #elif DEBUG || OTHER
 inx
 #else
 iny
 #endif
#else
 dex
#endif
 .import binary "_data.bin"
 .import binary "_data.bin", 4
 .import c64 "_data.bin", 4, 3
 .import text "_text.bin"
 .var f = LoadBinary("_data.bin", "C64FILE, A=$0, B=$10")
 .byte f.getASize(), f.getBSize(), f.getB(0), f.getSize()
 .fill f.getASize(), f.getA(i)
