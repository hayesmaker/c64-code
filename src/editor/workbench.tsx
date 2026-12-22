import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { Download, FilePlus2, FileUp, Play, X } from 'lucide-react'
import { runnable } from '@/asm/build'
import {
  addFile,
  baseName,
  cleanPath,
  deleteFile,
  fileFromBytes,
  findFile,
  isText,
  putFiles,
  renameFile,
  setMain,
  setText,
} from '@/project/project'
import { exportZip } from '@/project/archive'
import { useCurrentProject } from '@/storage/use-current-project'
import { readFiles } from '@/platform/read-files'
import { safeFileName, saveFile } from '@/platform/save-file'
import { Breadcrumbs } from '@/components/worksheet/breadcrumbs'
import { ConfirmDialog, PromptDialog } from '@/components/dialogs'
import { SaveStatus } from '@/components/save-status'
import { showToast } from '@/components/toast'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { BuildPanel } from './build-panel'
import { CodeEditor } from './code-editor'
import { CodeIndex, fileAt, lineOf, wordAt } from './code-index'
import { FileTree } from './file-tree'
import { signature } from './help-tooltip'
import { Splitter, useStoredSize } from './splitter'
import { useBuild } from './use-build'
import type { Known } from './asm-language'
import type { BuildTab, Uses } from './build-panel'
import type { Jump } from './code-editor'
import type { Place } from './code-index'
import type { Project } from '@/project/project'

const EmulatorPanel = lazy(() =>
  import('@/emulator/emulator-panel').then((m) => ({
    default: m.EmulatorPanel,
  })),
)

const NOTHING = { symbols: [], definitions: [], references: [], lines: [] }

type DialogState =
  | { kind: 'new' }
  | { kind: 'rename'; path: string }
  | { kind: 'delete'; path: string }
  | null

/** The project page: files, code, build results and the C64. */
export function Workbench() {
  const { session, project, status, error: saveError } = useCurrentProject()
  const { result, error, build } = useBuild(project)
  const [tabs, setTabs] = useState([project.main])
  const [chosen, setChosen] = useState(project.main)
  const [jump, setJump] = useState<Jump | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [c64, setC64] = useState<{
    prg: Uint8Array
    run: number
    note?: string
  } | null>(null)
  const [buildTab, setBuildTab] = useState<BuildTab>('problems')
  const [uses, setUses] = useState<Uses | null>(null)
  /** Where jumps left from, newest last. */
  const visited = useRef<Array<Place>>([])
  const addInput = useRef<HTMLInputElement>(null)
  const filesWidth = useStoredSize('c64-code:files', 220, 140, 480)
  const buildHeight = useStoredSize('c64-code:build', 180, 72, 600)
  const c64Width = useStoredSize('c64-code:c64', 440, 260, 1000)

  // Tabs of files that were renamed or deleted elsewhere just drop out.
  const openTabs = tabs.filter((t) => findFile(project, t))
  const active = findFile(project, chosen)
    ? chosen
    : (openTabs[0] ?? project.main)
  const file = findFile(project, active)

  const open = (path: string) => {
    setTabs((t) => (t.includes(path) ? t : [...t, path]))
    setChosen(path)
  }
  const close = (path: string) => {
    const left = openTabs.filter((t) => t !== path)
    setTabs(left)
    if (path === active)
      setChosen(left[Math.max(0, openTabs.indexOf(path) - 1)] ?? project.main)
  }

  /** Apply a change that may be refused, with the reason. */
  const change = (fn: (p: Project) => Project): boolean => {
    try {
      session.update(fn)
      return true
    } catch (e) {
      showToast((e as Error).message, 4000)
      return false
    }
  }

  const run = async () => {
    const r = await build()
    if (!r) return
    if (!r.ok) {
      showToast('Fix the problems first, then run it')
      return
    }
    if (!r.program) {
      showToast('There is no code to run yet')
      return
    }
    const { prg, sys } = runnable(r.program.bytes)
    setC64((c) => ({
      prg,
      run: (c?.run ?? 0) + 1,
      note:
        sys === undefined
          ? undefined
          : `There is no BASIC start line, so this runs SYS ${sys} (the first byte). Use BasicUpstart2 to choose where it starts.`,
    }))
  }
  const latestRun = useRef(run)
  latestRun.current = run

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return
      // Capture phase: the C64 would take the key otherwise.
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) void latestRun.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const diagnostics = useMemo(() => result?.diagnostics ?? [], [result])
  const broken = useMemo(
    () =>
      new Set(
        diagnostics.filter((d) => d.severity === 'error').map((d) => d.file),
      ),
    [diagnostics],
  )
  // Names from the last build that got as far as running the source, so
  // they last while a line is half typed.
  const [index, setIndex] = useState(() => new CodeIndex(NOTHING))
  const [known, setKnown] = useState<Known>(NOTHING)
  useEffect(() => {
    if (!result?.passes) return
    setIndex(new CodeIndex(result))
    if (result.ok) setKnown(result)
  }, [result])

  const jumpTo = ({ file: path, line, col }: Place) => {
    open(path)
    setJump((j) => ({ path, line, col, id: (j?.id ?? 0) + 1 }))
  }
  /** Look a name up in a build of the source as it is now, if that works. */
  const lookUp = async (at: Place) => {
    const fresh = await build()
    const names = fresh?.passes ? new CodeIndex(fresh) : index
    return { names, definition: names.definition(project, at) }
  }
  const goToDefinition = async (at: Place) => {
    const path = fileAt(project, at)
    const to = path
      ? { file: path, line: 1, col: 1 }
      : (await lookUp(at)).definition
    if (!to) {
      const word = wordAt(lineOf(project, at), at.col)
      if (word) showToast(`‘${word}’ isn’t defined in this project`)
      return
    }
    visited.current.push(at)
    jumpTo(to)
  }
  const findUses = async (at: Place) => {
    const { names, definition } = await lookUp(at)
    if (!definition) {
      showToast('Put the cursor on a name to find its uses')
      return
    }
    setUses({
      name: signature(definition),
      places: names
        .uses(definition)
        .map((p) => ({ ...p, text: lineOf(project, p) })),
    })
    setBuildTab('uses')
  }
  const goBack = () => {
    let to = visited.current.pop()
    while (to && !findFile(project, to.file)) to = visited.current.pop()
    if (to) jumpTo(to)
  }

  return (
    <div className="flex h-dvh flex-col overflow-clip bg-desk p-3 compact:p-1.5">
      <div className="flex min-h-0 flex-1 flex-col overflow-clip rounded-[10px] border border-rule bg-paper">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-rule px-4">
          <Breadcrumbs items={[{ label: project.name }]} />
          <h1 className="sr-only">{project.name}</h1>
          <div className="flex-1" />
          <SaveStatus status={status} error={saveError} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Download aria-hidden="true" /> Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                disabled={!result?.program}
                onSelect={() =>
                  result?.program &&
                  saveFile(result.program.name, result.program.bytes)
                }
              >
                Program ({result?.program?.name ?? '.prg'})
              </DropdownMenuItem>
              {result?.files
                .filter((f) => f.bytes !== result.program?.bytes)
                .map((f) => (
                  <DropdownMenuItem
                    key={f.name}
                    onSelect={() => saveFile(baseName(f.name), f.bytes)}
                  >
                    {f.name}
                  </DropdownMenuItem>
                ))}
              <DropdownMenuItem
                onSelect={() =>
                  saveFile(
                    `${safeFileName(project.name)}.zip`,
                    exportZip(project),
                    'application/zip',
                  )
                }
              >
                Whole project (.zip)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" title="Run (Ctrl+Enter)" onClick={() => void run()}>
            <Play aria-hidden="true" className="fill-current" /> Run
          </Button>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside
            className="flex shrink-0 flex-col border-r border-rule-soft"
            style={{ width: filesWidth.size }}
          >
            <div className="flex h-9 shrink-0 items-center border-b border-rule-soft pr-1 pl-3">
              <span className="flex-1 text-sm font-medium">Files</span>
              <Button
                variant="ghost"
                size="icon-sm"
                title="New file"
                aria-label="New file"
                onClick={() => setDialog({ kind: 'new' })}
              >
                <FilePlus2 />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Add files from this device"
                aria-label="Add files from this device"
                onClick={() => addInput.current?.click()}
              >
                <FileUp />
              </Button>
              <input
                ref={addInput}
                type="file"
                multiple
                aria-label="Add files"
                className="hidden"
                onChange={(e) => {
                  const list = [...(e.target.files ?? [])]
                  e.target.value = ''
                  void readFiles(list).then((incoming) =>
                    change((p) =>
                      putFiles(
                        p,
                        incoming.map((f) => fileFromBytes(f.path, f.bytes)),
                      ),
                    ),
                  )
                }}
              />
            </div>
            <FileTree
              project={project}
              active={active}
              broken={broken}
              onOpen={open}
              onRename={(path) => setDialog({ kind: 'rename', path })}
              onDelete={(path) => setDialog({ kind: 'delete', path })}
              onMakeMain={(path) => change((p) => setMain(p, path))}
            />
          </aside>
          <Splitter
            label="Width of the file list"
            direction="vertical"
            panel={filesWidth}
            grows={1}
          />

          <main className="flex min-w-0 flex-1 flex-col">
            <div
              role="tablist"
              aria-label="Open files"
              className="flex h-9 shrink-0 overflow-x-auto border-b border-rule-soft"
            >
              {openTabs.map((path) => (
                <div
                  key={path}
                  className={cn(
                    'flex shrink-0 items-center border-r border-rule-soft pr-1 text-sm text-muted-foreground',
                    path === active && 'bg-accent text-accent-foreground',
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={path === active}
                    title={path}
                    className={cn(
                      'h-full pr-1 pl-3',
                      broken.has(path) && 'text-destructive',
                    )}
                    onClick={() => setChosen(path)}
                  >
                    {baseName(path)}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Close ${path}`}
                    onClick={() => close(path)}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {file && isText(file) ? (
                <CodeEditor
                  path={active}
                  text={file.text}
                  diagnostics={diagnostics}
                  names={{
                    known,
                    help: (at) => index.help(project, at),
                    goToDefinition: (at) => void goToDefinition(at),
                    findUses: (at) => void findUses(at),
                    goBack,
                  }}
                  jump={jump}
                  onChange={(path, text) =>
                    session.update((p) => setText(p, path, text))
                  }
                />
              ) : (
                file && <BinaryView bytes={file.bytes} />
              )}
            </div>
            <Splitter
              label="Height of the build panel"
              direction="horizontal"
              panel={buildHeight}
              grows={-1}
            />
            <div className="shrink-0" style={{ height: buildHeight.size }}>
              <BuildPanel
                result={result}
                error={error}
                uses={uses}
                tab={buildTab}
                onTab={setBuildTab}
                onJump={jumpTo}
              />
            </div>
          </main>

          {c64 && (
            <>
              <Splitter
                label="Width of the C64"
                direction="vertical"
                panel={c64Width}
                grows={-1}
              />
              <div className="shrink-0" style={{ width: c64Width.size }}>
                <Suspense fallback={null}>
                  <EmulatorPanel
                    prg={c64.prg}
                    run={c64.run}
                    note={c64.note}
                    onRestart={() =>
                      setC64((c) => c && { ...c, run: c.run + 1 })
                    }
                    onClose={() => setC64(null)}
                  />
                </Suspense>
              </div>
            </>
          )}
        </div>
      </div>

      <PromptDialog
        open={dialog?.kind === 'new'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="New file"
        label="File name"
        placeholder="sprites.asm or lib/irq.asm"
        submitLabel="Create"
        onSubmit={(name) => {
          if (change((p) => addFile(p, name))) open(cleanPath(name))
        }}
      />
      <PromptDialog
        open={dialog?.kind === 'rename'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Rename or move"
        label="File name, with its folder"
        initialValue={dialog?.kind === 'rename' ? dialog.path : ''}
        onSubmit={(name) => {
          if (dialog?.kind !== 'rename') return
          const from = dialog.path
          if (!change((p) => renameFile(p, from, name))) return
          const to = cleanPath(name)
          setTabs((t) => t.map((x) => (x === from ? to : x)))
          if (chosen === from) setChosen(to)
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete file?"
        description={
          dialog?.kind === 'delete' && (
            <>“{dialog.path}” will be removed from this project for good.</>
          )
        }
        onConfirm={() =>
          dialog?.kind === 'delete' && change((p) => deleteFile(p, dialog.path))
        }
      />
    </div>
  )
}

/** The start of a binary file, as a hex dump. */
function BinaryView({ bytes }: { bytes: Uint8Array }) {
  const rows = Math.min(256, Math.ceil(bytes.length / 16))
  return (
    <div className="h-full overflow-auto p-4">
      <p className="mb-3 text-sm text-muted-foreground">
        {bytes.length.toLocaleString()} bytes. Use it in code with .import
        binary or LoadBinary.
      </p>
      <pre className="font-mono text-xs leading-5">
        {Array.from({ length: rows }, (_, r) => {
          const row = [...bytes.subarray(r * 16, r * 16 + 16)]
          return `${(r * 16).toString(16).padStart(4, '0')}  ${row
            .map((b) => b.toString(16).padStart(2, '0'))
            .join(' ')}\n`
        }).join('')}
        {rows * 16 < bytes.length && '…'}
      </pre>
    </div>
  )
}
