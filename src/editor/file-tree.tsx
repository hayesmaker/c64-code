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
import type { Project } from '@/project/project'

/** Projects with more files than this start with their folders closed. */
const MANY = 60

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
 * The project's files, under a heading for each folder. Drawing hundreds of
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
  /** Folders opened or closed by hand. */
  const [set, setSet] = useState<Record<string, boolean>>({})
  const folders = new Map<string, typeof project.files>()
  for (const f of project.files) {
    const folder = f.path.slice(0, -baseName(f.path).length)
    folders.set(folder, [...(folders.get(folder) ?? []), f])
  }
  const groups = [...folders].sort(([a], [b]) => a.localeCompare(b))

  return (
    <nav aria-label="Files" className="min-h-0 flex-1 overflow-auto pb-2">
      {groups.map(([folder, files]) => {
        const open =
          !folder ||
          (set[folder] ??
            (project.files.length <= MANY ||
              files.some((f) => f.path === active || f.path === project.main)))
        return (
          <div key={folder}>
            {folder && (
              <button
                type="button"
                aria-expanded={open}
                title={folder}
                className={cn(
                  'flex w-full items-center gap-1 px-2 pt-2 pb-1 text-left font-mono text-xs text-muted-foreground hover:text-foreground',
                  !open &&
                    files.some((f) => broken.has(f.path)) &&
                    'text-destructive',
                )}
                onClick={() => setSet((s) => ({ ...s, [folder]: !open }))}
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn('size-3.5 shrink-0', open && 'rotate-90')}
                />
                {/* A long path keeps its end, which tells folders apart. */}
                <span dir="rtl" className="truncate">
                  <bdi dir="ltr">{folder}</bdi>
                </span>
              </button>
            )}
            {open && (
              <ul>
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
                          'flex h-8 w-full items-center gap-2 pr-9 pl-3 text-left text-sm hover:bg-muted',
                          f.path === active &&
                            'bg-accent text-accent-foreground hover:bg-accent',
                          broken.has(f.path) && 'text-destructive',
                        )}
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
            )}
          </div>
        )
      })}
    </nav>
  )
}, looksSame)
