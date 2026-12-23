import { baseName, findFile, isText } from '@/project/project'
import { readManifests } from './import-pad'
import type { BinaryFile, Project, TextFile } from '@/project/project'
import type { PlannedAsset } from './import-pad'
import type { CharsetMode, PadCharset, PadMap, PadSpriteSet } from './pad-file'

/** A C64-Pad project's assets as they are in a project here. */
export interface PadFolder {
  name: string
  folder: string
  /** Sprite sets, then charsets, then maps. */
  assets: Array<PlannedAsset>
}

const MODES: Partial<Record<string, CharsetMode>> = {
  hires: 'hires',
  multicolour: 'multicolor',
  'extended background colour': 'ecm',
  'multicolour bitmap': 'bitmap',
}

/** The .asm files of a project that are C64-Pad assets, by their manifest. */
export function assetPaths(project: Pick<Project, 'files'>): Set<string> {
  const here = new Set(project.files.map((f) => f.path))
  return new Set(
    readManifests(project).flatMap(({ folder, assets }) =>
      assets
        .map((a) => `${folder}${a.label}.asm`)
        .filter((path) => here.has(path)),
    ),
  )
}

/**
 * Read back what a program that shows them needs to know, from the files that
 * assetFiles made: a project doesn't have the C64-Pad file itself.
 */
export function readAssets(project: Pick<Project, 'files'>): Array<PadFolder> {
  return readManifests(project).map(({ folder, name, assets }) => {
    const sprites: Array<PlannedAsset> = []
    const charsets: Array<PlannedAsset & { asset: PadCharset }> = []
    const maps: Array<PlannedAsset> = []
    const files = assets.flatMap(({ id, label, charset }) => {
      const asm = findFile(project, `${folder}${label}.asm`)
      return asm && isText(asm)
        ? [new AssetFile(project, folder, id, label, asm, charset)]
        : []
    })
    for (const f of files) {
      const set = f.sprites()
      if (set) sprites.push(f.planned(set))
      const chars = f.charset()
      if (chars) charsets.push({ ...f.planned(chars), asset: chars })
    }
    for (const f of files) {
      const map = f.map(charsets.map((c) => c.asset))
      if (map) maps.push(f.planned(map))
    }
    return { name, folder, assets: [...sprites, ...charsets, ...maps] }
  })
}

class AssetFile {
  private readonly data: Array<BinaryFile>

  constructor(
    project: Pick<Project, 'files'>,
    folder: string,
    private readonly id: string,
    private readonly label: string,
    private readonly asm: TextFile,
    private readonly charsetId: string | undefined,
  ) {
    this.data = [...asm.text.matchAll(/^\s*\.import binary "([^"]+)"/gm)]
      .map((m) => findFile(project, `${folder}${m[1]}`))
      .flatMap((f) => (f && !isText(f) ? [f] : []))
  }

  planned<T extends PlannedAsset['asset']>(asset: T) {
    return {
      asset,
      label: this.label,
      files: [this.asm, ...this.data] as PlannedAsset['files'],
      state: 'same' as const,
      edited: false,
    }
  }

  sprites(): PadSpriteSet | undefined {
    const title = /^\/\/ Sprites "(.*)", from the C64-Pad/.exec(this.asm.text)
    const data = this.bytes('.bin')
    if (!title || !data) return undefined
    const line = /^\.label \w+?_\d+ = \w+ \+ (\d+) {2}\/\/ (.*)$/gm
    return {
      kind: 'sprites',
      id: this.id,
      name: title[1],
      multicolour1: 0,
      multicolour2: 0,
      animations: [],
      sprites: [...this.asm.text.matchAll(line)].map(([, at, about]) => ({
        id: at,
        name: about,
        colour: 0,
        // The name comes first, and can have anything in it.
        multicolour: /, multicolour(, expand X)?(, expand Y)?$/.test(about),
        expandX: /, expand X(, expand Y)?$/.test(about),
        expandY: /, expand Y$/.test(about),
        data: data.slice(Number(at), Number(at) + 63),
      })),
    }
  }

  charset(): PadCharset | undefined {
    const title = /^\/\/ Charset "(.*)", ([a-z ]+), from the C64-Pad/.exec(
      this.asm.text,
    )
    const mode = MODES[title?.[2] ?? '']
    const data = this.bytes('-chars.bin')
    const colours = this.bytes('-colours.bin')
    if (!title || !mode || !data || !colours) return undefined
    return {
      kind: 'charset',
      id: this.id,
      name: title[1],
      mode,
      data,
      colours,
      screenColours: this.bytes('-screen.bin') ?? new Uint8Array(colours),
      attributes: new Uint8Array(colours.length),
      attributeNames: [],
      background: 0,
      multicolour1: 0,
      multicolour2: 0,
      ecmBackgrounds: [],
    }
  }

  map(charsets: Array<PadCharset>): PadMap | undefined {
    const title =
      /^\/\/ Map "(.*)", (\d+) x (\d+), drawn with charset "(.*)", from the C64-Pad/.exec(
        this.asm.text,
      )
    const low = this.bytes('-map.bin') ?? this.bytes('-map-lo.bin')
    if (!title || !low) return undefined
    const high = this.bytes('-map-hi.bin')
    const cells = Uint16Array.from(low, (c, i) => c + (high?.[i] ?? 0) * 256)
    const [, name, width, height, drawnWith] = title
    if (cells.length !== Number(width) * Number(height)) return undefined
    const charset =
      charsets.find((c) => c.id === this.charsetId) ??
      charsets.find((c) => c.name === drawnWith)
    return (
      charset && {
        kind: 'map',
        id: this.id,
        name,
        charset,
        width: Number(width),
        height: Number(height),
        cells,
        cellColours: null,
      }
    )
  }

  private bytes(end: string): Uint8Array | undefined {
    return this.data.find((f) => baseName(f.path) === `${this.label}${end}`)
      ?.bytes
  }
}
