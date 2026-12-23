import type { AsmSymbol } from '@/asm/types'

/**
 * An address as people type it: `$d020`, `53280`, `d020`, a name from the
 * program, or any of them `+ 1`.
 */
export function parseAddress(
  typed: string,
  symbols: Array<AsmSymbol>,
): number | undefined {
  const text = typed.trim()
  const sum = /^(.+?)\s*([+-])\s*([^+-]+)$/.exec(text)
  if (sum) {
    const a = parseAddress(sum[1], symbols)
    const b = parseAddress(sum[3], symbols)
    if (a === undefined || b === undefined) return undefined
    return (a + (sum[2] === '+' ? b : -b)) & 0xffff
  }
  const named = symbols.find((s) => s.name === text)?.value
  const value =
    named ??
    (/^\d+$/.test(text)
      ? parseInt(text, 10)
      : /^(?:\$|0x)?[0-9a-f]+$/i.test(text)
        ? parseInt(text.replace(/^(?:\$|0x)/i, ''), 16)
        : NaN)
  return Number.isInteger(value) && value >= 0 && value <= 0xffff
    ? value
    : undefined
}

/** What addresses are called, for the disassembly. */
export function addressNames(symbols: Array<AsmSymbol>): Map<number, string> {
  const names = new Map<number, string>()
  for (const s of symbols)
    if (s.kind === 'label' && !s.name.includes('[') && !names.has(s.value))
      names.set(s.value, s.name)
  return names
}
