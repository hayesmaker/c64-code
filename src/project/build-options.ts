/**
 * Options for the assembler, written as on KickAssembler's command line, so
 * they can be copied from a build script:
 *
 *   -define DEBUG -libdir lib :LIVES=5
 */
export interface BuildOptions {
  defines: Array<string>
  libDirs: Array<string>
  /** What `cmdLineVars` holds. */
  vars: Record<string, string>
  /** For a build list: the folder the results go in. */
  outDir?: string
  /** For a build list: also make a .sym file with the labels. */
  symbolFile?: boolean
}

/** About the files KickAssembler writes: fine to leave in, no use here. */
export const IGNORED = ['-vicesymbols', '-showmem', '-debugdump']
export const IGNORED_WITH_VALUE = ['-o', '-log', '-symbolfiledir']

export function parseBuildOptions(text: string): {
  options: BuildOptions
  /** What is wrong with it, if anything. */
  error?: string
} {
  const options: BuildOptions = { defines: [], libDirs: [], vars: {} }
  const words = [...text.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map((m) =>
    m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a?: string, b?: string) =>
      String(a ?? b),
    ),
  )
  const fail = (error: string) => ({ options, error })
  if (text.replace(/"[^"]*"|'[^']*'/g, '').match(/["']/))
    return fail('A quote is missing its other half')
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const variable = /^:([^=]+)=(.*)$/s.exec(word)
    if (variable) {
      options.vars[variable[1]] = variable[2]
      continue
    }
    const name = word.toLowerCase()
    if (IGNORED.includes(name)) continue
    if (name === '-symbolfile') {
      options.symbolFile = true
      continue
    }
    if (!['-define', '-libdir', '-odir', ...IGNORED_WITH_VALUE].includes(name))
      return fail(
        word.startsWith(':')
          ? `Write ${word} as :NAME=value`
          : `${word} isn’t an option here. There are -define NAME, -libdir FOLDER and :NAME=value`,
      )
    const value = words.at(++i)
    if (i >= words.length || !value || /^[-:]/.test(value))
      return fail(`${word} needs something after it`)
    if (name === '-define') options.defines.push(value)
    if (name === '-libdir') options.libDirs.push(value)
    if (name === '-odir') options.outDir = value
  }
  return { options }
}
