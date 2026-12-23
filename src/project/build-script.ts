import { isBuildList, parseBuildList } from '@/asm/build-list'
import { parseBuildOptions } from './build-options'
import { baseName, findFile, isText } from './project'
import type { ListLine } from '@/asm/build-list'
import type { Project, ProjectFile, TextFile } from './project'

/** Its second line. Without that it's a file like any other. */
const MARK = '# Made by C64-Code'

/** Whether we made this, so it can be made again. */
export const isBuildScript = (f: ProjectFile) =>
  /^[^/]*\.sh$/.test(f.path) &&
  isText(f) &&
  f.text.split(/\r?\n/, 2).at(1)?.startsWith(MARK) === true

/**
 * What a project's build list does, as a shell script that runs the real
 * KickAssembler. None for a project without a build list, or one that's wrong.
 */
export function buildScript(project: Project): TextFile | undefined {
  const { main, files, options = '' } = project
  if (!isBuildList(main)) return undefined
  const { lines, diagnostics } = parseBuildList({
    main,
    paths: files.map((f) => f.path),
    readFile: (path) => {
      const f = findFile(project, path)
      return f && (isText(f) ? new TextEncoder().encode(f.text) : f.bytes)
    },
    options: parseBuildOptions(options).options,
  })
  if (diagnostics.length || !lines.length) return undefined
  return { path: scriptName(project), text: write(baseName(main), lines) }
}

/** build.sh, unless the project has one of its own. */
function scriptName(project: Project): string {
  const free = (name: string) => {
    const f = findFile(project, name)
    return !f || isBuildScript(f)
  }
  if (free('build.sh')) return 'build.sh'
  const stem = baseName(project.main).replace(/\.build$/i, '')
  for (let n = 1; ; n++) {
    const name = `build-${stem}${n > 1 ? `-${n}` : ''}.sh`
    if (free(name)) return name
  }
}

function write(list: string, lines: Array<ListLine>): string {
  return `#!/bin/sh
${MARK} from ${list}, which says what to build: every export writes
# this file again. Remove these lines if you change it, and it will be kept.
#
# It needs Java and KickAssembler (http://theweb.dk/KickAssembler). Put
# KickAss.jar here, or say where it is:
#
#     KICKASS=/path/to/KickAss.jar ./build.sh
set -e
KICKASS=\${KICKASS:+$(cd "$(dirname "$KICKASS")" && pwd)/$(basename "$KICKASS")}
cd "$(dirname "$0")"
top=$(pwd)
KICKASS=\${KICKASS:-$top/KickAss.jar}
if [ ! -f "$KICKASS" ]; then
    echo "There is no $KICKASS: set KICKASS to where KickAss.jar is" >&2
    exit 1
fi

# assemble SOURCE FOLDER OPTIONS...: what it makes goes in the folder
assemble() {
    source=$1
    folder=$2
    shift 2
    mkdir -p "$folder"
    echo "== $source"
    java -jar "$KICKASS" "$source" -odir "$folder" "$@"
}

${lines.map(command).join('\n')}
`
}

function command({ pattern, many, options }: ListLine): string {
  const { outDir, defines, libDirs, vars, symbolFile } = options
  // As in KickAssembler, next to the source file unless told otherwise.
  const folder = outDir ?? pattern.replace(/\/?[^/]*$/, '')
  const flags = [
    ...(symbolFile ? ['-symbolfile'] : []),
    ...defines.map((d) => `-define ${quote(d)}`),
    ...libDirs.map((d) => `-libdir ${inTop(d)}`),
    ...Object.entries(vars).map(([k, v]) => quote(`:${k}=${v}`)),
  ]
  const run = (source: string, to: string) =>
    ['assemble', source, to, ...flags].join(' ')
  if (!many) return run(quote(pattern), inTop(folder))
  // Only the * and ? can stand for something, so the rest is quoted.
  const glob = pattern.replace(/[^*?]+/g, quote)
  const to =
    outDir === undefined ? '"$top/$(dirname "$source")"' : inTop(outDir)
  return `for source in ${glob}; do\n    ${run('"$source"', to)}\ndone`
}

/** A word for the shell to take as it is. */
const quote = (s: string) =>
  /^[\w./:=@%+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`

const inTop = (folder: string) => {
  const tidy = folder.replace(/^(\.?\/)+|^\.$|\/+$/g, '')
  return tidy ? `"$top"/${quote(tidy)}` : '"$top"'
}
