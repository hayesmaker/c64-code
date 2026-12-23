/** Save a file: in the browser, a download. The app ports get their own way. */
export function saveFile(
  filename: string,
  data: string | Uint8Array,
  mimeType = 'application/octet-stream',
) {
  const blob = new Blob(
    [typeof data === 'string' ? data : data.slice().buffer],
    { type: mimeType },
  )
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** File-name-safe version of a project's name. */
export function safeFileName(name: string): string {
  return (
    name
      .trim()
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  )
}
