*=$1000
.byte sqrt(16), pow(2, 5), abs(-3), min(1, 2), max(1, 2), mod(17, 5), floor(2.9), ceil(2.1), round(2.5)
.byte round(-2.5) & $ff, signum(-9) & $ff, 7 / 2, 1 << 7, $1234 >> 4 & $ff, 5 ^ 1, 6 | 1, -1 & $0f
.fill 64, round(127.5 + 127.5 * sin(toRadians(i * 360 / 64)))
.fill 64, 127.5 + 127.5 * cos(i * 2 * PI / 64)
.fill 16, atan2(i, 8) * 40
.dword $ffffffff, 1 << 31, 1 << 40 >> 36
.word >$123456, <$123456, $12345 & $ffff
.byte true ? 1 : 2, 1 > 2 ? 1 : 2, (1 == 1 && 2 != 3) ? 7 : 8
.byte exp(1), log(10), log10(1000), hypot(3, 4), cbrt(27), toDegrees(PI) / 2
