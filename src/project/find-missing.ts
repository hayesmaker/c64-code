import { parseBuildOptions } from './build-options'
import type { Project } from './project'

/**
 * Folders that would make a file that can't be found turn up, if they were
 * given with -libdir: the nearest to the file that asks for it first.
 */
export function foldersWith(
  { files }: Pick<Project, 'files'>,
  name: string,
  from: string,
): Array<string> {
  const wanted = `/${name.replace(/\\/g, '/').replace(/^(\.?\/)+/, '')}`
  const asker = from.split('/')
  const shared = (folder: string) => {
    const parts = folder.split('/')
    const i = parts.findIndex((p, at) => p !== asker[at])
    return i < 0 ? parts.length : i
  }
  return files
    .filter((f) => f.path.endsWith(wanted))
    .map((f) => f.path.slice(0, -wanted.length))
    .sort(
      (a, b) =>
        shared(b) - shared(a) || a.length - b.length || a.localeCompare(b),
    )
}

/** Build options with another folder to search. */
export function withLibDir(options: string, folder: string): string {
  if (parseBuildOptions(options).options.libDirs.includes(folder))
    return options
  const quoted = !/[\s"']/.test(folder)
    ? folder
    : folder.includes('"')
      ? `'${folder}'`
      : `"${folder}"`
  return `${options} -libdir ${quoted}`.trim()
}
