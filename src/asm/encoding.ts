import { RAW_BYTE_BASE } from './lexer'

export const ENCODINGS = [
  'ascii',
  'petscii_mixed',
  'petscii_upper',
  'screencode_mixed',
  'screencode_upper',
] as const

export type Encoding = (typeof ENCODINGS)[number]

const isLower = (c: number) => c >= 0x61 && c <= 0x7a
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a

/** One character as a byte. `\$ff` escapes pass through every encoding. */
export function encodeChar(ch: string, encoding: Encoding): number {
  const c = ch.charCodeAt(0)
  if (c >= RAW_BYTE_BASE && c < RAW_BYTE_BASE + 256) return c - RAW_BYTE_BASE
  // The pound sign and arrows, which PETSCII has and ASCII doesn't.
  const special = { '£': 0x5c, '↑': 0x5e, '←': 0x5f }[ch]
  const code = special ?? c & 0xff
  switch (encoding) {
    case 'ascii':
      return code
    case 'petscii_mixed':
      return isLower(code) ? code - 0x20 : isUpper(code) ? code + 0x80 : code
    case 'petscii_upper':
      return code
    case 'screencode_mixed':
      return isUpper(code) || code < 0x40
        ? code
        : isLower(code)
          ? code - 0x60
          : code < 0x60
            ? code - 0x40
            : code
    case 'screencode_upper':
      return code >= 0x40 && code < 0x60 ? code - 0x40 : code
  }
}
