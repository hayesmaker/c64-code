import { crc32 } from '@/platform/zip'
import { isBuildList, parseBuildList } from '@/asm/build-list'
import { findPrograms } from '@/asm/other-programs'
import { safeFileName } from '@/platform/save-file'
import {
  ProjectError,
  baseName,
  findFile,
  isText,
  putFiles,
} from '@/project/project'
import { targetSource } from './sources'
import type { Project, ProjectFile, TextFile } from '@/project/project'
import type { TargetId } from './sources'

/**
 * What a project makes: a program by itself, or that program on a cartridge, a
 * disk or a tape. The project doesn't store it: a target is a source file that
 * makes it and a build list, and what they are is read back from them.
 */
export interface Target {
  id: TargetId
  name: string
  /** With its article, for sentences. */
  what: string
  extension: string
  about: string
}

export const TARGETS: Array<Target> = [
  {
    id: 'prg',
    name: 'Program',
    what: 'a program',
    extension: '.prg',
    about: 'One file, up to 63K. The simplest one, and the quickest to try.',
  },
  {
    id: 'easyflash',
    name: 'EasyFlash',
    what: 'an EasyFlash cartridge',
    extension: '.crt',
    about: '512K to use here, of its 1 MB, and any program fits.',
  },
  {
    id: 'ocean',
    name: 'Ocean 512K',
    what: 'an Ocean cartridge',
    extension: '.crt',
    about: '512K, and any program fits.',
  },
  {
    id: 'magicdesk',
    name: 'Magic Desk',
    what: 'a Magic Desk cartridge',
    extension: '.crt',
    about: '32K to 512K (128K at first), and any program fits.',
  },
  {
    id: 'gmod2',
    name: 'GMod2',
    what: 'a GMod2 cartridge',
    extension: '.crt',
    about: '512K, and any program fits.',
  },
  {
    id: 'cart8k',
    name: '8K',
    what: 'an 8K cartridge',
    extension: '.crt',
    about: 'The classic kind, for a program of up to 7.7K.',
  },
  {
    id: 'cart16k',
    name: '16K',
    what: 'a 16K cartridge',
    extension: '.crt',
    about:
      'For a program of up to 15.7K that doesn’t use BASIC, and ends before $a000.',
  },
  {
    id: 'd64',
    name: 'Disk',
    what: 'a disk',
    extension: '.d64',
    about: 'For the 1541 drive: 170K, with files your program can load.',
  },
  {
    id: 'd81',
    name: 'Big disk',
    what: 'a big disk',
    extension: '.d81',
    about:
      'For the 1581 drive: 790K. The C64 here hasn’t got one, so Run starts the program without its disk.',
  },
  {
    id: 'tap',
    name: 'Tape',
    what: 'a tape',
    extension: '.tap',
    about:
      'Loads at a real tape’s speed. The C64 here has no tape drive, so Run starts the program without it.',
  },
]

export const targetOf = (id: TargetId): Target =>
  TARGETS.find((t) => t.id === id) ?? TARGETS[0]

export const isCartridgeTarget = (id: TargetId) =>
  targetOf(id).extension === '.crt'

/** Where the program goes on its way to a cartridge, disk or tape. */
const FOLDER = 'build'

/**
 * The first line of the files made here: which target it's for, and a checksum
 * of the rest, to tell whether someone has changed it since.
 */
const MARK = /^\/\/ C64-Code target: (\w+)(?: \((\w+)\))?\r?\n/

const sum = (text: string) =>
  crc32(new TextEncoder().encode(text.replace(/\r\n/g, '\n')))
    .toString(16)
    .padStart(8, '0')

const marked = (id: TargetId, text: string) =>
  `// C64-Code target: ${id} (${sum(text)})\n${text}`

/** The target that a file made here is for. */
export function madeFor(
  f: ProjectFile | undefined,
): { id: TargetId; changed: boolean } | undefined {
  const mark = f && isText(f) ? MARK.exec(f.text) : null
  if (!mark || !f || !isText(f)) return undefined
  const target = TARGETS.find((t) => t.id === mark[1])
  return (
    target && {
      id: target.id,
      changed: mark[2] !== sum(f.text.slice(mark[0].length)),
    }
  )
}

export interface Current {
  /** None for a build list that wasn't made here. */
  id: TargetId | undefined
  /** The source file of the program that goes on it. */
  program: string | undefined
}

export function currentTarget(project: Project): Current {
  const { main } = project
  if (!isBuildList(main)) return { id: 'prg', program: main }
  const sources = listed(project)
  // Someone may have written one of the two all over again
  const made =
    madeFor(findFile(project, main)) ??
    madeFor(findFile(project, sources.at(-1) ?? ''))
  return {
    id: made?.id,
    program: made && sources.length > 1 ? sources[0] : undefined,
  }
}

/** The source files of the project's build list, in order. */
function listed({ main, files }: Project): Array<string> {
  const list = findFile({ files }, main)
  if (!list || !isText(list)) return []
  return parseBuildList({
    main,
    paths: files.map((f) => f.path),
    readFile: () => new TextEncoder().encode(list.text),
    options: { defines: [], libDirs: [], vars: {} },
  }).steps.map((s) => s.source)
}

/** The programs that could go on a cartridge, disk or tape; the likely first. */
export function programsFor(project: Project): Array<string> {
  const { files, main } = project
  const { program } = currentTarget(project)
  const others = findPrograms(files, program ?? main).filter(
    (path) => !madeFor(findFile(project, path)),
  )
  return program === undefined ? others : [program, ...others]
}

export function setTarget(
  project: Project,
  id: TargetId,
  {
    program = programsFor(project).at(0),
    prg,
  }: {
    program?: string
    /** What the program's file is called, when not after its source. */
    prg?: string
  } = {},
): {
  project: Project
  /** Files of the target before that someone has changed: they're still here. */
  kept: Array<string>
} {
  if (program === undefined || !findFile(project, program))
    throw new ProjectError('There’s no program in this project to put on it')
  const before = currentTarget(project)
  if (before.id === id && before.program === program)
    return { project, kept: [] }
  // Those of the target before go, unless they were changed
  const old = before.id && before.id !== 'prg' ? listed(project).at(-1) : ''
  const kept: Array<string> = []
  const files = project.files.filter((f) => {
    if (!old || (f.path !== old && f.path !== project.main)) return true
    if (madeFor(f)?.changed === false) return false
    kept.push(f.path)
    return true
  })
  const base: Project = { ...project, files, main: program }
  if (id === 'prg') return { project: base, kept }

  const names = {
    title: titleOf(project.name),
    file: safeFileName(project.name),
    prg: prg ?? `${stemOf(program)}.prg`,
  }
  // One that was changed earlier is picked up again
  const usable = (f: ProjectFile) =>
    isText(f) && madeFor(f)?.id === id && f.text.includes(`"${names.prg}"`)
  const again = files.find((f) => /^[^/]*\.asm$/.test(f.path) && usable(f))
  const source: TextFile =
    again && isText(again)
      ? again
      : {
          path: freeName(files, id, 'asm'),
          text: marked(id, targetSource(id, names)),
        }
  const list: TextFile = {
    path: freeName(files, id, 'build'),
    text: marked(
      id,
      `//
// Run does this: it makes your program, and then ${targetOf(id).what} with it.
// Files that your program loads can be made here too, in lines between them.

${inList(program)} -odir ${FOLDER}
${inList(source.path)} -odir ${FOLDER} -libdir ${FOLDER}
`,
    ),
  }
  return {
    project: { ...putFiles(base, [source, list]), main: list.path },
    kept: kept.filter((path) => path !== source.path),
  }
}

const stemOf = (path: string) => baseName(path).replace(/\.[^.]*$/, '')

const inList = (path: string) => (/\s/.test(path) ? `"${path}"` : path)

/** Capitals that the C64 has, for its directory and the like. */
const titleOf = (name: string) =>
  name
    .normalize('NFD')
    .toUpperCase()
    .replace(/[^A-Z0-9 !#$%&'()*+,\-./:;<=>?@]/g, '')
    .trim()
    .slice(0, 32) || 'PROGRAM'

function freeName(files: Array<ProjectFile>, stem: string, ext: string) {
  for (let n = 1; ; n++) {
    const path = `${stem}${n > 1 ? `-${n}` : ''}.${ext}`
    if (!files.some((f) => f.path === path)) return path
  }
}

/**
 * After a file has a new name: the same for where the build list and the
 * target's source mention it.
 */
export function followRename(
  project: Project,
  from: string,
  to: string,
): Project {
  const list = findFile(project, project.main)
  if (!list || !isText(list) || !isBuildList(list.path)) return project
  const change = (f: TextFile, text: string): TextFile => {
    const made = madeFor(f)
    const body = text.replace(MARK, '')
    return {
      ...f,
      text: made && !made.changed ? marked(made.id, body) : text,
    }
  }
  const lines = list.text.split('\n').map((line) => {
    const [, space = '', name = '', rest = ''] =
      /^(\s*)("[^"]*"|[^\s"]+)(.*)$/s.exec(line) ?? []
    return name.replace(/"/g, '') === from
      ? `${space}${inList(to)}${rest}`
      : line
  })
  const text = lines.join('\n')
  if (text === list.text) return project
  const prg = (path: string) => `"${stemOf(path)}.prg"`
  return putFiles(project, [
    change(list, text),
    ...project.files
      .filter(isText)
      .filter((f) => madeFor(f) && f !== list && f.text.includes(prg(from)))
      .map((f) => change(f, f.text.replaceAll(prg(from), prg(to)))),
  ])
}
