import { zipFiles } from '@/platform/zip'
import { unzip } from '@/platform/unzip'
import { buildScript, isBuildScript } from './build-script'
import {
  ProjectError,
  cleanPath,
  createProject,
  fileFromBytes,
  isText,
} from './project'
import type { Project, ProjectFile } from './project'

/**
 * Projects leave the app as a .zip of ordinary files, so they work with
 * KickAssembler and Git as they are. This small file inside remembers the
 * project's name and main file.
 */
export const MANIFEST = 'c64code.json'

export function exportZip(project: Project): Uint8Array {
  const manifest = JSON.stringify(
    {
      format: 'c64code-project',
      version: 1,
      name: project.name,
      main: project.main,
      ...(project.options && { options: project.options }),
    },
    null,
    2,
  )
  const script = buildScript(project)
  return zipFiles([
    { name: MANIFEST, data: `${manifest}\n` },
    ...project.files
      .filter((f) => f.path !== MANIFEST && !isBuildScript(f))
      .map((f) => ({ name: f.path, data: isText(f) ? f.text : f.bytes })),
    ...(script
      ? [{ name: script.path, data: script.text, executable: true }]
      : []),
  ])
}

export interface Incoming {
  path: string
  bytes: Uint8Array
}

/** Things in a folder that are never part of the program. */
const IGNORED =
  /(^|\/)(\.git|\.idea|\.vscode|node_modules|__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/

/** A new project from a zip, a folder, or a handful of files. */
export async function importProject(
  name: string,
  incoming: Array<Incoming>,
): Promise<Project> {
  const only = incoming.length === 1 ? incoming[0] : undefined
  const files =
    only && /\.zip$/i.test(only.path) ? await unzip(only.bytes) : incoming
  const kept = files
    .filter((f) => !IGNORED.test(f.path))
    .map((f) => ({ ...f, path: cleanPath(f.path) }))
  const base = commonFolder(kept.map((f) => f.path))
  const inside = kept.map((f) => ({ ...f, path: f.path.slice(base.length) }))
  const manifest = readManifest(inside.find((f) => f.path === MANIFEST))
  const all: Array<ProjectFile> = inside
    .filter((f) => f.path !== MANIFEST)
    .map((f) => fileFromBytes(f.path, f.bytes))
    // Made again by every export
    .filter((f) => !isBuildScript(f))
  if (all.length && all.every((f) => /\.c64pad$/i.test(f.path)))
    throw new ProjectError(
      'There are only C64-Pad projects in this. Import one .c64pad file by itself to start a project from it.',
    )
  if (!all.some(isText))
    throw new ProjectError('There are no source files in this')
  const main = all.some((f) => f.path === manifest?.main)
    ? manifest?.main
    : undefined
  return createProject({
    name: manifest?.name ?? name,
    files: all,
    main,
    options: manifest?.options,
  })
}

function readManifest(
  file?: Incoming,
): { name?: string; main?: string; options?: string } | null {
  if (!file) return null
  try {
    const raw = JSON.parse(new TextDecoder().decode(file.bytes)) as Record<
      string,
      unknown
    >
    return {
      name: typeof raw.name === 'string' ? raw.name : undefined,
      main: typeof raw.main === 'string' ? raw.main : undefined,
      options: typeof raw.options === 'string' ? raw.options : undefined,
    }
  } catch {
    return null
  }
}

/** The folder everything sits in ("game/"), or "". */
export function commonFolder(paths: Array<string>): string {
  if (!paths.length) return ''
  const folders = paths.map((p) => p.split('/').slice(0, -1))
  const first = folders[0]
  let n = 0
  while (n < first.length && folders.every((f) => f[n] === first[n])) n++
  return n ? `${first.slice(0, n).join('/')}/` : ''
}
