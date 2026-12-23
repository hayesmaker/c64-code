/**
 * A project: a folder of files, one of which is assembled. All changes return
 * a new project (or the same one, when nothing changed).
 */

import { parseBuildOptions } from './build-options'

export const PROJECT_VERSION = 1

export interface TextFile {
  path: string
  text: string
}

export interface BinaryFile {
  path: string
  bytes: Uint8Array
}

export type ProjectFile = TextFile | BinaryFile

export interface Project {
  version: typeof PROJECT_VERSION
  id: string
  name: string
  /** Path of the file that gets assembled. */
  main: string
  /** For the assembler, as on KickAssembler's command line. */
  options?: string
  files: Array<ProjectFile>
  createdAt: string
  updatedAt: string
}

export class ProjectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProjectError'
  }
}

export const isText = (f: ProjectFile): f is TextFile => 'text' in f

const STARTER = `// Rainbow text: press Run (Ctrl+Enter) to see it on the C64.

BasicUpstart2(start)

.const MIDDLE = 12 * 40 + 10            // row 12, column 10
.const SCREEN = $0400 + MIDDLE
.const COLOURS = $d800 + MIDDLE

* = $1000 "Main"

start:
    sei                     // no interrupts: they'd upset the timing
    jsr $e544               // clear the screen (a KERNAL routine)
    lda #BLACK
    sta $d020               // border
    sta $d021               // background

    ldx #19
print:
    lda message,x
    sta SCREEN,x
    dex
    bpl print

loop:
    lda $d012               // the line being drawn
    cmp #251                // wait for the one under the picture,
    bne loop                // so this happens once a frame

    inc frame
    lda frame
    lsr                     // a new colour every 4 frames
    lsr
    tay
    ldx #19
paint:
    tya
    and #7
    tay
    lda rainbow,y
    sta COLOURS,x
    iny
    dex
    bpl paint
    jmp loop

frame:
    .byte 0
message:
    .text "hello from c64-code!"
rainbow:
    .byte RED, ORANGE, YELLOW, GREEN, CYAN, LIGHT_BLUE, PURPLE, WHITE
`

export function createProject({
  name,
  files,
  main,
  options,
}: {
  name: string
  files?: Array<ProjectFile>
  main?: string
  options?: string
}): Project {
  const now = new Date().toISOString()
  const all = sortFiles(files ?? [{ path: 'main.asm', text: STARTER }])
  return {
    version: PROJECT_VERSION,
    id: crypto.randomUUID(),
    name,
    main: main ?? guessMain(all),
    ...(options && { options }),
    files: all,
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Which file to assemble, for a folder that doesn't say: one called main.asm,
 * else the source file no other file imports.
 */
export function guessMain(files: Array<ProjectFile>): string {
  const sources = files
    .filter(isText)
    .filter((f) => /\.(asm|s|a)$/i.test(f.path))
  const named = sources.find((f) => /(^|\/)main\.asm$/i.test(f.path))
  if (named) return named.path
  const imported = importedNames(sources)
  const tops = sources.filter((f) => !imported.has(baseName(f.path)))
  const largest = (list: Array<TextFile>) =>
    [...list].sort((a, b) => b.text.length - a.text.length).at(0)
  return (largest(tops) ?? largest(sources) ?? files.at(0))?.path ?? 'main.asm'
}

/** Names, without folders, of all files that these mention importing. */
export const importedNames = (sources: Array<TextFile>): Set<string> =>
  new Set(
    sources.flatMap((f) =>
      [...f.text.matchAll(/[#.]import(?:if)?[^"\n]*"([^"]+)"/g)].map((m) =>
        baseName(m[1]),
      ),
    ),
  )

export const baseName = (path: string) => path.replace(/^.*\//, '')

export function touchProject(p: Project): Project {
  return { ...p, updatedAt: new Date().toISOString() }
}

export function renameProject(p: Project, name: string): Project {
  return name === p.name ? p : { ...p, name }
}

export function findFile(
  p: Pick<Project, 'files'>,
  path: string,
): ProjectFile | undefined {
  return p.files.find((f) => f.path === path)
}

export function setText(p: Project, path: string, text: string): Project {
  const file = findFile(p, path)
  if (!file || !isText(file) || file.text === text) return p
  return {
    ...p,
    files: p.files.map((f) => (f === file ? { path, text } : f)),
  }
}

export function setMain(p: Project, path: string): Project {
  return path === p.main || !findFile(p, path) ? p : { ...p, main: path }
}

/** Set the assembler's options; throws if they can't be used. */
export function setOptions(p: Project, options: string): Project {
  const text = options.trim()
  const { error } = parseBuildOptions(text)
  if (error) throw new ProjectError(error)
  return text === (p.options ?? '') ? p : { ...p, options: text }
}

/** Tidy a path someone typed; throws if it can't be used. */
export function cleanPath(path: string): string {
  const parts = path
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.')
  if (!parts.length) throw new ProjectError('A file needs a name')
  if (parts.includes('..'))
    throw new ProjectError("A file can't be outside the project")
  return parts.join('/')
}

/** Add files; ones with the path of an existing file replace it. */
export function putFiles(p: Project, files: Array<ProjectFile>): Project {
  if (!files.length) return p
  const paths = new Set(files.map((f) => f.path))
  return {
    ...p,
    files: sortFiles([...p.files.filter((f) => !paths.has(f.path)), ...files]),
  }
}

export function addFile(p: Project, path: string): Project {
  const clean = cleanPath(path)
  if (findFile(p, clean))
    throw new ProjectError(`There is already a file called ${clean}`)
  return putFiles(p, [{ path: clean, text: '' }])
}

export function renameFile(p: Project, from: string, to: string): Project {
  const clean = cleanPath(to)
  const file = findFile(p, from)
  if (!file || clean === from) return p
  if (findFile(p, clean))
    throw new ProjectError(`There is already a file called ${clean}`)
  return {
    ...p,
    main: p.main === from ? clean : p.main,
    files: sortFiles(
      p.files.map((f) => (f === file ? { ...f, path: clean } : f)),
    ),
  }
}

export function deleteFile(p: Project, path: string): Project {
  if (path === p.main)
    throw new ProjectError(
      "This is the file that gets assembled, so it can't be deleted. Make another file the main one first.",
    )
  return { ...p, files: p.files.filter((f) => f.path !== path) }
}

/** By folder, folders after the files beside them. */
function sortFiles(files: Array<ProjectFile>): Array<ProjectFile> {
  return [...files].sort((a, b) => a.path.localeCompare(b.path))
}

const TEXT_NAMES =
  /\.(asm|s|a|inc|lib|build|sym|txt|md|json|cfg|sh|py|js|ts|csv|xml|yml|yaml|html|css|log)$|(^|\/)[^./]+$/i

/** Bytes from disk as a project file: text when it looks like it. */
export function fileFromBytes(path: string, bytes: Uint8Array): ProjectFile {
  if (TEXT_NAMES.test(path) && !bytes.includes(0)) {
    try {
      return {
        path,
        text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      }
    } catch {
      // Older sources are often Latin-1 rather than UTF-8.
      if (/\.(asm|s|a|inc|lib)$/i.test(path))
        return { path, text: new TextDecoder('windows-1252').decode(bytes) }
    }
  }
  return { path, bytes }
}

/** Check a project read from storage or a file. */
export function checkProject(raw: unknown): Project {
  const p = raw as Partial<Project> | null
  if (typeof p !== 'object' || p === null || !Array.isArray(p.files))
    throw new ProjectError('This project is damaged')
  if (typeof p.version !== 'number' || Number(p.version) > PROJECT_VERSION)
    throw new ProjectError(
      'This project was saved by a newer C64-Code: please update the app',
    )
  return p as Project
}
