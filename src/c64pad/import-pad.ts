import { MNEMONICS } from '@/asm/opcodes'
import { crc32 } from '@/platform/zip'
import { baseName, findFile, isText, putFiles } from '@/project/project'
import { asmLabel, assetFiles } from './asset-files'
import type { Project, ProjectFile } from '@/project/project'
import type { AssetFiles, Where } from './asset-files'
import type { PadAsset, PadProject } from './pad-file'

/**
 * Bringing a C64-Pad project's assets into a project, and up to date when it
 * is added again. Its files get a folder of their own, with a small file that
 * remembers which asset has which label: code goes on working when something
 * is renamed in C64-Pad, or the folder is moved here.
 */
export const PAD_MANIFEST = 'c64pad.json'
const FORMAT = 'c64code-c64pad'

interface Remembered {
  /** C64-Pad's id. */
  id: string
  label: string
  /** Checksum of the .asm as it was made, to tell if someone changed it. */
  crc: number
  /** For a map: the id of its charset. */
  charset?: string
}

/** The program made to show the assets. */
interface Main {
  path: string
  /** Checksum of it as it was made, to tell if someone changed it. */
  crc: number
}

export interface PlannedAsset {
  asset: PadAsset
  label: string
  files: AssetFiles['files']
  state: 'new' | 'changed' | 'same'
  /** Its .asm has been changed by hand, which an update would undo. */
  edited: boolean
}

export interface ImportPlan {
  pad: PadProject
  folder: string
  assets: Array<PlannedAsset>
  /** Labels of assets here that C64-Pad no longer has. Their files stay. */
  gone: Array<string>
  remembered: Array<Remembered>
  main?: Main
}

/** What adding a C64-Pad project would do. */
export function planImport(project: Project, pad: PadProject): ImportPlan {
  const before = findManifest(project, pad.id)
  const here = project.main.slice(0, -baseName(project.main).length)
  const folder = before?.folder ?? newFolder(project, here, pad)
  const where: Where = {
    folder,
    from: folder.startsWith(here) ? folder.slice(here.length) : folder,
    project: pad.name,
  }
  const remembered = before?.assets ?? []
  const known = new Map(remembered.map((r) => [r.id, r]))
  const present = (r: Remembered) =>
    !!findFile(project, `${folder}${r.label}.asm`)

  // Labels in use come first: a new asset must not take one from them.
  const taken = new Set<string>()
  const made = new Map<string, { label: string; files: AssetFiles['files'] }>()
  const claim = (asset: PadAsset, label: string, sure: boolean): boolean => {
    const { files, names } = assetFiles(asset, label, where)
    if (!sure && (names.some((n) => taken.has(n)) || MNEMONICS.has(label)))
      return false
    names.forEach((n) => taken.add(n))
    made.set(asset.id, { label, files })
    return true
  }
  for (const asset of pad.assets) {
    const r = known.get(asset.id)
    if (r && present(r)) claim(asset, r.label, true)
  }
  for (const asset of pad.assets) {
    if (made.has(asset.id)) continue
    const label = asmLabel(asset.name, asset.kind)
    if (claim(asset, label, false)) continue
    for (let n = 1; ; n++)
      if (claim(asset, `${label}_${asset.kind}${n > 1 ? `_${n}` : ''}`, false))
        break
  }

  const ids = new Set(pad.assets.map((a) => a.id))
  return {
    pad,
    folder,
    remembered,
    main: before?.main,
    gone: remembered
      .filter((r) => !ids.has(r.id) && present(r))
      .map((r) => r.label),
    assets: pad.assets.flatMap((asset) => {
      const files = made.get(asset.id)
      if (!files) return []
      const r = known.get(asset.id)
      const asm = r && findFile(project, files.files[0].path)
      const same = files.files.every((f) => sameFile(f, project))
      return {
        asset,
        ...files,
        state: !asm ? 'new' : same ? 'same' : 'changed',
        edited: !!asm && !same && checksum(asm) !== r.crc,
      }
    }),
  }
}

/** Do it, for the assets with these ids. */
export function applyImport(
  project: Project,
  plan: ImportPlan,
  ids: ReadonlySet<string>,
): Project {
  const chosen = plan.assets.filter((a) => ids.has(a.asset.id))
  if (!chosen.length) return project
  const assets: Array<Remembered> = [
    ...plan.remembered.filter((r) => !ids.has(r.id)),
    ...chosen.map(({ asset, label, files }) => ({
      id: asset.id,
      label,
      crc: checksum(files[0]),
      ...(asset.kind === 'map' && { charset: asset.charset.id }),
    })),
  ].sort((a, b) => (a.label < b.label ? -1 : 1))
  const manifest = {
    format: FORMAT,
    version: 1,
    about:
      'Keep this file: it lets C64-Code update these assets when their C64-Pad project is added again.',
    project: { id: plan.pad.id, name: plan.pad.name },
    assets,
    ...(plan.main && { main: plan.main }),
  }
  return putFiles(project, [
    ...chosen.flatMap((a) => a.files),
    {
      path: `${plan.folder}${PAD_MANIFEST}`,
      text: `${JSON.stringify(manifest, null, 2)}\n`,
    },
  ])
}

const checksum = (f: ProjectFile) =>
  crc32(isText(f) ? new TextEncoder().encode(f.text) : f.bytes)

function sameFile(made: ProjectFile, project: Project): boolean {
  const now = findFile(project, made.path)
  if (!now) return false
  if (isText(made)) return isText(now) && now.text === made.text
  return (
    !isText(now) &&
    now.bytes.length === made.bytes.length &&
    now.bytes.every((b, i) => b === made.bytes[i])
  )
}

/** A folder named after the C64-Pad project, by the main file. */
function newFolder(project: Project, here: string, pad: PadProject): string {
  const name = asmLabel(pad.name, 'c64pad').replace(/^_/, '').replace(/_/g, '-')
  for (let n = 1; ; n++) {
    const folder = `${here}${name}${n > 1 ? `-${n}` : ''}/`
    if (!project.files.some((f) => f.path.startsWith(folder))) return folder
  }
}

const findManifest = (project: Project, id: string) =>
  readManifests(project).find((m) => m.id === id)

interface Manifest {
  /** C64-Pad's id of the project. */
  id: string
  name: string
  folder: string
  path: string
  assets: Array<Remembered>
  main?: Main
}

/** The C64-Pad projects that a project has assets of. */
export function readManifests(
  project: Pick<Project, 'files'>,
): Array<Manifest> {
  return project.files.flatMap((f) => {
    if (baseName(f.path) !== PAD_MANIFEST || !isText(f)) return []
    try {
      const raw = JSON.parse(f.text) as {
        format?: unknown
        project?: { id?: unknown; name?: unknown }
        assets?: Array<Partial<Remembered>>
        main?: Partial<Main>
      }
      const id = raw.project?.id
      if (raw.format !== FORMAT || typeof id !== 'string') return []
      const { path, crc: made } = raw.main ?? {}
      return [
        {
          id,
          name:
            typeof raw.project?.name === 'string'
              ? raw.project.name.replace(/\s+/g, ' ')
              : 'C64-Pad',
          folder: f.path.slice(0, -PAD_MANIFEST.length),
          path: f.path,
          assets: (raw.assets ?? []).flatMap(
            ({ id: asset, label, crc, charset }) =>
              typeof asset === 'string' &&
              /^[a-z_][a-z0-9_]*$/.test(label ?? '')
                ? [
                    {
                      id: asset,
                      label: label ?? '',
                      crc: crc ?? 0,
                      ...(typeof charset === 'string' && { charset }),
                    },
                  ]
                : [],
          ),
          ...(typeof path === 'string' &&
            typeof made === 'number' && { main: { path, crc: made } }),
        },
      ]
    } catch {
      // Not ours, or broken: as if it wasn't there.
      return []
    }
  })
}

/** Remember that a program was made for this file, and what it was like. */
export function rememberMain(
  project: Project,
  folder: string,
  main: Main,
): Project {
  const path = `${folder}${PAD_MANIFEST}`
  const f = findFile(project, path)
  if (!f || !isText(f)) return project
  const manifest = JSON.parse(f.text) as Record<string, unknown>
  return putFiles(project, [
    { path, text: `${JSON.stringify({ ...manifest, main }, null, 2)}\n` },
  ])
}
