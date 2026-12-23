export interface Change {
  from: number
  to: number
  insert: string
}

/**
 * The changes that turn one text into another, kept small so that the cursor
 * and breakpoints stay where they were. Lines end in \n.
 */
export function textChanges(before: string, after: string): Array<Change> {
  const a = before.split('\n')
  const b = after.split('\n')
  if (a.length !== b.length) return difference(before, after, 0)
  let from = 0
  return a.flatMap((line, i) => {
    const change = difference(line, b[i], from)
    from += line.length + 1
    return change
  })
}

function difference(a: string, b: string, offset: number): Array<Change> {
  if (a === b) return []
  const most = Math.min(a.length, b.length)
  let start = 0
  while (start < most && a[start] === b[start]) start++
  let end = 0
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return [
    {
      from: offset + start,
      to: offset + a.length - end,
      insert: b.slice(start, b.length - end),
    },
  ]
}
