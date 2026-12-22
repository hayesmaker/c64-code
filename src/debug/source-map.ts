import type { LineSpan } from '@/asm/types'

/** Line numbers with breakpoints, for each file. */
export type Breakpoints = Partial<Record<string, Array<number>>>

/** Which source line made the instruction at an address, and the reverse. */
export class SourceMap {
  private readonly byAddress = new Map<number, LineSpan>()
  private readonly byFile = new Map<string, Map<number, Array<number>>>()

  constructor(lines: Array<LineSpan>) {
    for (const span of lines) {
      if (span.opcode === undefined) continue
      // Of segments that share memory, the last one is what's most likely there.
      this.byAddress.set(span.address, span)
      let file = this.byFile.get(span.file)
      if (!file) this.byFile.set(span.file, (file = new Map()))
      const list = file.get(span.line)
      if (list) list.push(span.address)
      else file.set(span.line, [span.address])
    }
  }

  place(address: number): { file: string; line: number } | undefined {
    return this.byAddress.get(address)
  }

  hasCode(file: string, line: number): boolean {
    return !!this.byFile.get(file)?.has(line)
  }

  /** The line itself if it has an instruction, or the next one that does. */
  nearest(file: string, line: number): number | undefined {
    let found: number | undefined
    for (const l of this.byFile.get(file)?.keys() ?? [])
      if (l >= line && (found === undefined || l < found)) found = l
    return found
  }

  /** Everywhere the code of these lines went: a macro's, many times over. */
  addresses(breakpoints: Breakpoints): Array<number> {
    return Object.entries(breakpoints).flatMap(([file, lines]) =>
      (lines ?? []).flatMap((l) => this.byFile.get(file)?.get(l) ?? []),
    )
  }
}

export function toggle(
  breakpoints: Breakpoints,
  file: string,
  line: number,
): Breakpoints {
  const lines = breakpoints[file] ?? []
  return {
    ...breakpoints,
    [file]: lines.includes(line)
      ? lines.filter((l) => l !== line)
      : [...lines, line].sort((a, b) => a - b),
  }
}
