import { EllipsisVertical, FileCode2, FileDigit, Play } from 'lucide-react'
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

/** The project's files, under a heading for each folder. */
export function FileTree({
  project,
  active,
  broken,
  onOpen,
  onRename,
  onDelete,
  onMakeMain,
}: {
  project: Project
  active: string
  /** Files with errors in them. */
  broken: ReadonlySet<string>
  onOpen: (path: string) => void
  onRename: (path: string) => void
  onDelete: (path: string) => void
  onMakeMain: (path: string) => void
}) {
  const folders = new Map<string, typeof project.files>()
  for (const f of project.files) {
    const folder = f.path.slice(0, -baseName(f.path).length)
    folders.set(folder, [...(folders.get(folder) ?? []), f])
  }
  const groups = [...folders].sort(([a], [b]) => a.localeCompare(b))

  return (
    <nav aria-label="Files" className="min-h-0 flex-1 overflow-auto pb-2">
      {groups.map(([folder, files]) => (
        <div key={folder}>
          {folder && (
            <div className="truncate px-3 pt-3 pb-1 font-mono text-xs text-muted-foreground">
              {folder}
            </div>
          )}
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
        </div>
      ))}
    </nav>
  )
}
