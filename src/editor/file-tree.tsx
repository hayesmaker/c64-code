import { memo, useState } from 'react'
import {
  ChevronRight,
  EllipsisVertical,
  FileCode2,
  FileDigit,
  Play,
} from 'lucide-react'
import { baseName, isText } from '@/project/project'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { Project, ProjectFile } from '@/project/project'

interface Folder {
  /** From the top of the project, with a / at the end; '' for the top. */
  path: string
  folders: Array<Folder>
  files: Array<ProjectFile>
}

/** The files by folder, folders inside folders. */
export function folderTree(files: Array<ProjectFile>): Folder {
  const top: Folder = { path: '', folders: [], files: [] }
  const all = new Map([['', top]])
  const at = (path: string): Folder => {
    const known = all.get(path)
    if (known) return known
    const folder: Folder = { path, folders: [], files: [] }
    all.set(path, folder)
    at(path.replace(/[^/]+\/$/, '')).folders.push(folder)
    return folder
  }
  for (const f of files)
    at(f.path.slice(0, -baseName(f.path).length)).files.push(f)
  for (const { folders } of all.values())
    folders.sort((a, b) => a.path.localeCompare(b.path))
  return top
}

/** How far each level is indented, in pixels. */
const STEP = 14

interface FileTreeProps {
  project: Project
  active: string
  /** Files with errors in them. */
  broken: ReadonlySet<string>
  /** C64-Pad assets, which can be shown. */
  assets: ReadonlySet<string>
  onOpen: (path: string) => void
  onRename: (path: string) => void
  onDelete: (path: string) => void
  onMakeMain: (path: string) => void
  onShow: (path: string) => void
}

/** Whether both would look the same: what is in the files doesn't matter. */
function looksSame(a: FileTreeProps, b: FileTreeProps): boolean {
  return (
    a.active === b.active &&
    a.project.main === b.project.main &&
    a.broken.size === b.broken.size &&
    a.assets.size === b.assets.size &&
    [...a.assets].every((path) => b.assets.has(path)) &&
    [...a.broken].every((path) => b.broken.has(path)) &&
    (a.project.files === b.project.files ||
      (a.project.files.length === b.project.files.length &&
        a.project.files.every((f, i) => {
          const g = b.project.files[i]
          return f.path === g.path && isText(f) === isText(g)
        })))
  )
}

/**
 * The project's files in their folders, which start closed. Drawing hundreds of
 * them takes long enough to notice, so typing in one doesn't. That leaves the
 * handlers of an earlier render in use: they mustn't depend on the project.
 */
export const FileTree = memo(function FileTree({
  project,
  active,
  broken,
  assets,
  onOpen,
  onRename,
  onDelete,
  onMakeMain,
  onShow,
}: FileTreeProps) {
  /** The folders that are open. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const flip = (path: string) =>
    setOpened((before) => {
      const next = new Set(before)
      if (!next.delete(path)) next.add(path)
      return next
    })

  const list = ({ folders, files }: Folder, depth: number) => (
    <ul>
      {folders.map((folder) => {
        const { path } = folder
        const open = opened.has(path)
        const holds = (file: string) => !open && file.startsWith(path)
        return (
          <li key={path}>
            <button
              type="button"
              aria-expanded={open}
              title={path}
              className={cn(
                'flex h-8 w-full items-center gap-1 pr-3 text-left text-sm hover:bg-muted',
                // Closed, it stands for what's in it.
                holds(active) && 'bg-accent text-accent-foreground',
                [...broken].some(holds) && 'text-destructive',
              )}
              style={{ paddingLeft: 8 + depth * STEP }}
              onClick={() => flip(path)}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn('size-3.5 shrink-0', open && 'rotate-90')}
              />
              <span className="truncate">
                {path.slice(0, -1).replace(/^.*\//, '')}/
              </span>
              {holds(project.main) && (
                <Play
                  aria-hidden="true"
                  className="size-3 shrink-0 fill-current opacity-60"
                />
              )}
            </button>
            {open && list(folder, depth + 1)}
          </li>
        )
      })}
      {files.map((f) => {
        const Icon = isText(f) ? FileCode2 : FileDigit
        const main = f.path === project.main
        return (
          <li key={f.path} className="group/file relative">
            <button
              type="button"
              title={f.path}
              aria-current={f.path === active ? 'true' : undefined}
              className={cn(
                'flex h-8 w-full items-center gap-2 pr-9 text-left text-sm hover:bg-muted',
                f.path === active &&
                  'bg-accent text-accent-foreground hover:bg-accent',
                broken.has(f.path) && 'text-destructive',
              )}
              style={{ paddingLeft: 12 + depth * STEP }}
              onClick={() => onOpen(f.path)}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{baseName(f.path)}</span>
              {main && (
                <Play
                  aria-label="Main file"
                  className="size-3 shrink-0 fill-current opacity-60"
                />
              )}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Actions for ${f.path}`}
                  className="absolute top-1 right-2 opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
                >
                  <EllipsisVertical aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {assets.has(f.path) && (
                  <DropdownMenuItem onSelect={() => onShow(f.path)}>
                    Show on the C64
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={main || !isText(f)}
                  onSelect={() => onMakeMain(f.path)}
                >
                  Make this the main file
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onRename(f.path)}>
                  Rename or move…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={main}
                  onSelect={() => onDelete(f.path)}
                >
                  Delete…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        )
      })}
    </ul>
  )

  return (
    <nav aria-label="Files" className="min-h-0 flex-1 overflow-auto pb-2">
      {list(folderTree(project.files), 0)}
    </nav>
  )
}, looksSame)
