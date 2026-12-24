import { useRef, useState } from 'react'
import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { EllipsisVertical, FileUp, FolderUp, Palette, Plus } from 'lucide-react'
import { createProject, renameProject } from '@/project/project'
import { exportZip, importProject } from '@/project/archive'
import { PadDialog } from '@/c64pad/pad-dialog'
import { isPadFile, readPadFile } from '@/c64pad/pad-file'
import { blankProject, withStarter } from '@/c64pad/starter'
import { NewProjectDialog } from '@/targets/target-dialog'
import { setTarget } from '@/targets/targets'
import { WorksheetLayout } from '@/components/worksheet/worksheet-layout'
import { Breadcrumbs } from '@/components/worksheet/breadcrumbs'
import { ConfirmDialog, PromptDialog } from '@/components/dialogs'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { projectRepository } from '@/storage/repository'
import { discardSession, openSession } from '@/storage/sessions'
import { readFiles } from '@/platform/read-files'
import { safeFileName, saveFile } from '@/platform/save-file'
import type { PadProject } from '@/c64pad/pad-file'
import type { ProjectSummary } from '@/storage/repository'
import type { Project } from '@/project/project'

export const Route = createFileRoute('/')({
  loader: () => projectRepository.list(),
  component: Projects,
})

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

type DialogState =
  | { kind: 'new' }
  | { kind: 'rename'; project: ProjectSummary }
  | { kind: 'delete'; project: ProjectSummary }
  | null

function Projects() {
  const projects = Route.useLoaderData()
  const router = useRouter()
  const navigate = useNavigate()
  const fileInput = useRef<HTMLInputElement>(null)
  const padInput = useRef<HTMLInputElement>(null)
  /** A C64-Pad project to start from, and the project it will be. */
  const [pad, setPad] = useState<{ from: PadProject; blank: Project }>()
  const folderInput = useRef<HTMLInputElement>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<void>) => {
    setError(null)
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const open = async (project: Project) => {
    await projectRepository.save(project)
    await navigate({
      to: '/projects/$projectId',
      params: { projectId: project.id },
    })
  }

  const rename = (id: string, name: string) =>
    run(async () => {
      const session = await openSession(id)
      session.update((p) => renameProject(p, name))
      await session.flush()
      await router.invalidate()
    })

  const duplicate = (summary: ProjectSummary) =>
    run(async () => {
      const original = (await openSession(summary.id)).getSnapshot().project
      const { files, main, options } = structuredClone(original)
      await projectRepository.save(
        createProject({
          name: `${original.name} copy`,
          files,
          main,
          options,
        }),
      )
      await router.invalidate()
    })

  const exportFile = (summary: ProjectSummary) =>
    run(async () => {
      const { project } = (await openSession(summary.id)).getSnapshot()
      saveFile(
        `${safeFileName(project.name)}.zip`,
        exportZip(project),
        'application/zip',
      )
    })

  const remove = (summary: ProjectSummary) =>
    run(async () => {
      discardSession(summary.id)
      await projectRepository.delete(summary.id)
      await router.invalidate()
    })

  const importFrom = (input: HTMLInputElement) => {
    const list = [...(input.files ?? [])]
    input.value = ''
    if (!list.length) return
    void run(async () => {
      const incoming = await readFiles(list)
      if (incoming.length === 1 && isPadFile(incoming[0].path)) {
        const from = readPadFile(incoming[0].bytes)
        if (!from.assets.length)
          throw new Error(
            `“${from.name}” has no sprites, charsets or maps in it yet`,
          )
        setPad({ from, blank: blankProject(from) })
        return
      }
      const folder = list[0].webkitRelativePath.split('/')[0]
      const name = folder || list[0].name.replace(/\.[^.]*$/, '')
      await open(await importProject(name, incoming))
    })
  }

  return (
    <WorksheetLayout
      title="My Projects"
      breadcrumbs={<Breadcrumbs items={[]} />}
      actions={
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <FileUp aria-hidden="true" /> Import
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={() => folderInput.current?.click()}>
                <FolderUp aria-hidden="true" /> A folder of source files…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                <FileUp aria-hidden="true" /> A .zip or single files…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => padInput.current?.click()}>
                <Palette aria-hidden="true" /> A C64-Pad project…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus aria-hidden="true" /> New project
          </Button>
        </>
      }
      className="overflow-auto p-6"
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        aria-label="Import files"
        className="hidden"
        onChange={(e) => importFrom(e.target)}
      />
      <input
        ref={folderInput}
        type="file"
        aria-label="Import a folder"
        className="hidden"
        {...{ webkitdirectory: '' }}
        onChange={(e) => importFrom(e.target)}
      />

      <input
        ref={padInput}
        type="file"
        accept=".c64pad"
        aria-label="Import a C64-Pad project"
        className="hidden"
        onChange={(e) => importFrom(e.target)}
      />

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-destructive px-4 py-3 text-destructive"
        >
          {error}
        </p>
      )}

      {projects.length === 0 ? (
        <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-4 text-center">
          <p className="text-lg">No projects on this device yet.</p>
          <p className="text-muted-foreground">
            Start a new one, or import a folder of KickAssembler source or a
            C64-Pad project.
          </p>
          <Button size="lg" onClick={() => setDialog({ kind: 'new' })}>
            <Plus aria-hidden="true" /> New project
          </Button>
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
          {projects.map((p) => (
            <li
              key={p.id}
              className="relative flex flex-col gap-1 rounded-lg border border-rule bg-paper p-4 hover:border-primary"
            >
              <Link
                to="/projects/$projectId"
                params={{ projectId: p.id }}
                className="pr-10 text-lg font-medium after:absolute after:inset-0"
              >
                {p.name}
              </Link>
              <span className="font-mono text-xs text-muted-foreground">
                {p.main} · {p.fileCount} {p.fileCount === 1 ? 'file' : 'files'}
              </span>
              <span className="text-xs text-muted-foreground">
                Edited {dateFormat.format(new Date(p.updatedAt))}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Actions for ${p.name}`}
                    className="absolute top-2 right-2 z-10"
                  >
                    <EllipsisVertical aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => setDialog({ kind: 'rename', project: p })}
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void duplicate(p)}>
                    Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportFile(p)}>
                    Export .zip
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setDialog({ kind: 'delete', project: p })}
                  >
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-10 text-center text-xs text-muted-foreground">
        C64-Code {__APP_VERSION__}
      </p>

      {pad && (
        <PadDialog
          pad={pad.from}
          project={pad.blank}
          starting
          onClose={() => setPad(undefined)}
          onApply={(change, _done, _open, show) => {
            setPad(undefined)
            void run(() => open(withStarter(change(pad.blank), pad.from, show)))
          }}
        />
      )}
      {dialog?.kind === 'new' && (
        <NewProjectDialog
          onClose={() => setDialog(null)}
          onCreate={(name, target) =>
            void run(() =>
              open(setTarget(createProject({ name }), target).project),
            )
          }
        />
      )}
      <PromptDialog
        open={dialog?.kind === 'rename'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Rename project"
        label="Project name"
        initialValue={dialog?.kind === 'rename' ? dialog.project.name : ''}
        onSubmit={(name) =>
          dialog?.kind === 'rename' && void rename(dialog.project.id, name)
        }
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete project?"
        description={
          dialog?.kind === 'delete' && (
            <>
              “{dialog.project.name}” and its files will be removed from this
              device. Export it first if you want a copy.
            </>
          )
        }
        onConfirm={() =>
          dialog?.kind === 'delete' && void remove(dialog.project)
        }
      />
    </WorksheetLayout>
  )
}
