import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Download,
  FilePlus2,
  FileUp,
  Play,
  Package,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { isBuildList } from '@/asm/build-list'
import { canStart, isCartridge, runnable } from '@/asm/build'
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
  setOptions,
  setText,
} from '@/project/project'
import { firstProgram, imageKind } from '@/targets/images'
import { TargetDialog } from '@/targets/target-dialog'
import {
  currentTarget,
  followRename,
  setTarget,
  targetOf,
} from '@/targets/targets'
import { PadDialog } from '@/c64pad/pad-dialog'
import { isPadFile, readPadFile } from '@/c64pad/pad-file'
import { assetPaths, readAssets } from '@/c64pad/project-assets'
import { isStarter, showInMain, viewer } from '@/c64pad/starter'
import { SourceMap, toggle } from '@/debug/source-map'
import { useStoredBreakpoints } from '@/debug/use-breakpoints'
import { useStoredWatches } from '@/debug/use-watches'
import { parseBuildOptions } from '@/project/build-options'
import { foldersWith, withLibDir } from '@/project/find-missing'
import { exportZip } from '@/project/archive'
import { buildScript } from '@/project/build-script'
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
import { RenameDialog } from './rename-dialog'
import { changed, planRename, renameAddress, renamed } from './rename'
import { Splitter, useStoredSize } from './splitter'
import { buildAside, useBuild } from './use-build'
import type { Known } from './asm-language'
import type { BuildTab, Uses } from './build-panel'
import type { Jump } from './code-editor'
import type { Help, Place } from './code-index'
import type { Renaming } from './rename'
import type { BuildResult } from '@/asm/build'
import type { AsmSymbol } from '@/asm/types'
import type { PadProject } from '@/c64pad/pad-file'
import type { ImageKind } from '@/targets/images'
import type { TargetId } from '@/targets/sources'
import type { Machine } from '@/debug/machine'
import type { Project } from '@/project/project'
import type { Incoming } from '@/project/archive'

const EmulatorPanel = lazy(() =>
  import('@/emulator/emulator-panel').then((m) => ({
    default: m.EmulatorPanel,
  })),
)

const NO_LINES: Array<number> = []

function sameFiles(a: Project['files'], b: Project['files']): boolean {
  if (a === b) return true
  const now = new Map(b.map((f) => [f.path, f]))
  return (
    a.length === b.length &&
    a.every((f) => {
      const g = now.get(f.path)
      if (!g) return false
      return isText(f)
        ? isText(g) && f.text === g.text
        : !isText(g) && f.bytes === g.bytes
    })
  )
}

/** How a disk or a tape is run. */
const NOTES: Record<ImageKind, string> = {
  d64: 'The disk is in drive 8. Its first program starts straight away, without the wait to load it.',
  d81: 'This C64 has no 1581 drive, so it starts the first program by itself. It can’t load the others.',
  tap: 'This C64 has no tape drive, so it starts the program by itself.',
}

const NOTHING = { symbols: [], definitions: [], references: [], lines: [] }

type DialogState =
  | { kind: 'new' }
  | { kind: 'options' }
  | { kind: 'target' }
  | { kind: 'rename'; path: string }
  | { kind: 'delete'; path: string }
  /** Replace what's in the main file with a program that shows an asset. */
  | { kind: 'show'; path: string }
  | null

/** The project page: files, code, build results and the C64. */
export function Workbench() {
  const { session, project, status, error: saveError } = useCurrentProject()
  const { result, error, build } = useBuild(project)
  /** The program's source, rather than the list that puts it on a disk. */
  const [opening] = useState(
    () => currentTarget(project).program ?? project.main,
  )
  const [tabs, setTabs] = useState([opening])
  const [chosen, setChosen] = useState(opening)
  const [jump, setJump] = useState<Jump | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [c64, setC64] = useState<{
    prg: Uint8Array
    /** A .d64, for the drive. */
    disk: Uint8Array | undefined
    run: number
    note?: string
    /** It shows an asset, rather than being the project's program. */
    viewing: boolean
    /** What was built, to tell if the code has changed since. */
    files: Project['files']
    options: string | undefined
    map: SourceMap
    symbols: Array<AsmSymbol>
    /** Where .break is. */
    breaks: Array<number>
  } | null>(null)
  const machine = useRef<Machine | undefined>(undefined)
  /** Address the C64 is stopped at. */
  const [stoppedAt, setStoppedAt] = useState<number | null>(null)
  const [breakpoints, setBreakpoints] = useStoredBreakpoints(project.id)
  const [watches, setWatches] = useStoredWatches(project.id)
  /** A name being renamed, with the project and build that it was found in. */
  const [renaming, setRenaming] = useState<{
    plan: Renaming
    project: Project
    built: BuildResult
  } | null>(null)
  const [buildTab, setBuildTab] = useState<BuildTab>('problems')
  const [uses, setUses] = useState<Uses | null>(null)
  /** Where jumps left from, newest last. */
  const visited = useRef<Array<Place>>([])
  /** C64-Pad projects waiting for a choice of what to add. */
  const [pads, setPads] = useState<Array<PadProject>>([])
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

  const add = (incoming: Array<Incoming>) => {
    const isPad = (f: Incoming) => isPadFile(f.path)
    try {
      const found = incoming.filter(isPad).map((f) => readPadFile(f.bytes))
      if (found.length) setPads((waiting) => [...waiting, ...found])
    } catch (e) {
      showToast((e as Error).message, 6000)
    }
    const others = incoming.filter((f) => !isPad(f))
    change((p) =>
      putFiles(
        p,
        others.map((f) => fileFromBytes(f.path, f.bytes)),
      ),
    )
  }

  const run = async () => {
    const r = await build()
    if (!r) return
    if (!r.ok) {
      showToast('Fix the problems first, then run it')
      return
    }
    start(r)
  }
  const start = (r: BuildResult, showing?: string) => {
    if (!r.program) {
      showToast('There is no code to run yet')
      return
    }
    const image = imageKind(r.program.bytes)
    const first = image ? firstProgram(r.program.bytes) : r.program.bytes
    if (!first) {
      showToast(`There’s no program on ${r.program.name} to start`, 4000)
      return
    }
    const cartridge = isCartridge(first)
    if (!cartridge && /\.crt$/i.test(r.program.name)) {
      showToast(
        `${r.program.name} isn’t a cartridge: it has to begin with C64 CARTRIDGE, in ASCII`,
        8000,
      )
      return
    }
    if (!cartridge && !canStart(first)) {
      showToast(
        `${r.program.name} can’t be started by itself: it has no BASIC start line, and sits where one would go. Another program has to load it, such as a cartridge: a build list can make one.`,
        8000,
      )
      return
    }
    const { prg, sys } = cartridge ? { prg: first } : runnable(first)
    setStoppedAt(null)
    setC64((c) => ({
      files: project.files,
      options: project.options,
      map: new SourceMap(r.lines),
      symbols: r.symbols,
      breaks: r.breakpoints,
      viewing: showing !== undefined,
      prg,
      disk: image === 'd64' ? r.program?.bytes : undefined,
      run: (c?.run ?? 0) + 1,
      note: showing
        ? `This is ${showing}. Run goes back to your program.`
        : sys === undefined
          ? image && NOTES[image]
          : `There is no BASIC start line, so this runs SYS ${sys} (the first byte). Use BasicUpstart2 to choose where it starts.`,
    }))
  }
  const show = async (path: string) => {
    try {
      const { main, files, shows } = viewer(project, path)
      const r = await buildAside({ main, files })
      const wrong = r.diagnostics.at(0)
      if (r.ok) start(r, shows)
      else
        showToast(
          `Can’t show it: ${wrong ? `${wrong.message} (${wrong.file}:${wrong.line})` : 'it doesn’t assemble'}`,
          6000,
        )
    } catch (e) {
      showToast((e as Error).message, 6000)
    }
  }
  // The file list keeps the handlers of an earlier render.
  const latestShow = useRef(show)
  latestShow.current = show
  const putInMain = (path: string) => {
    if (!change((p) => showInMain(p, path))) return
    open(project.main)
    showToast(`Run shows it now, from ${project.main}`, 4000)
  }

  /** Keys that work wherever the cursor is. True: it was for us. */
  const press = (e: KeyboardEvent): boolean => {
    const m = machine.current
    const paused = m?.status === 'paused'
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      if (!e.repeat) void run()
      return true
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    if (e.key === 'F5' && !e.shiftKey) {
      // A running C64 has an F5 of its own.
      if (!paused && document.activeElement instanceof HTMLCanvasElement)
        return false
      if (e.repeat) return true
      if (!c64) void run()
      else if (paused) m.resume()
      else m?.pause()
      return true
    }
    if (!c64 || (e.key !== 'F10' && e.key !== 'F11')) return false
    if (e.key === 'F10') m?.stepOver()
    else if (e.shiftKey) m?.stepOut()
    else m?.stepInto()
    return true
  }
  const latestPress = useRef(press)
  latestPress.current = press

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return
      if (!latestPress.current(e)) return
      // Capture phase: the C64 would take the key otherwise.
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const target = useMemo(() => currentTarget(project), [project])
  const changeTarget = (id: TargetId, program: string) => {
    // Its file may be called something else than its source, with .file
    const made = result?.ok ? result.program?.name : undefined
    const prg =
      program === project.main && made && /\.prg$/i.test(made)
        ? made
        : undefined
    let kept: Array<string> = []
    const done = change((p) => {
      const next = setTarget(p, id, { program, prg })
      kept = next.kept
      return next.project
    })
    if (!done) return
    showToast(
      `Run and Export make ${targetOf(id).what} now${kept.length ? `. You’ve changed ${kept.join(' and ')}, so ${kept.length > 1 ? 'they’re' : 'it’s'} still in the project` : ''}`,
      kept.length ? 7000 : 4000,
    )
  }

  const assets = useMemo(
    () => assetPaths({ files: project.files }),
    [project.files],
  )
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

  const jumpTo = ({ file: path, line, col }: Place, quiet = false) => {
    open(path)
    setJump((j) => ({ path, line, col, quiet, id: (j?.id ?? 0) + 1 }))
  }

  // --- Debugger ---

  const codeMap = useMemo(() => new SourceMap(index.result.lines), [index])
  const live = useCallback(
    (line: number) => codeMap.hasCode(active, line),
    [codeMap, active],
  )
  const toggleBreakpoint = (path: string, line: number) => {
    if (breakpoints[path]?.includes(line)) {
      setBreakpoints(toggle(breakpoints, path, line))
      return
    }
    const to = codeMap.nearest(path, line)
    if (to === undefined)
      showToast('There’s no instruction on this line or below it to stop at')
    else if (!breakpoints[path]?.includes(to))
      setBreakpoints(toggle(breakpoints, path, to))
  }
  /** The code isn't what's running any more. */
  const stale = useMemo(
    () =>
      !!c64 &&
      (c64.options !== project.options || !sameFiles(c64.files, project.files)),
    [c64, project.files, project.options],
  )
  // Lines that have moved since can't be matched with the program: keep the
  // breakpoints it has until the next run.
  const [stopsAt, setStopsAt] = useState<Array<number>>([])
  useEffect(() => {
    if (c64 && !stale)
      setStopsAt([...c64.map.addresses(breakpoints), ...c64.breaks])
  }, [c64, stale, breakpoints])
  const stopped =
    c64 && stoppedAt !== null
      ? c64.map.place(stoppedAt, machine.current?.read(stoppedAt))
      : undefined
  const onDebug = (m: Machine | undefined) => {
    machine.current = m
    const pc = m?.status === 'paused' ? m.registers().pc : null
    setStoppedAt(pc)
    const place = pc === null ? undefined : c64?.map.place(pc, m?.read(pc))
    if (place && findFile(project, place.file))
      jumpTo({ ...place, col: 1 }, true)
  }
  const help = (at: Place): Help | undefined => {
    const found = index.help(project, at)
    const m = machine.current
    if (found?.k !== 'name' || m?.status !== 'paused') return found
    const { kind, value } = found.definition
    const address =
      typeof value === 'number' &&
      value >= 0 &&
      value <= 0xffff &&
      (kind === 'label' || (kind === 'const' && value > 0xff))
    return address ? { ...found, now: m.read(value) } : found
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
  const startRename = async (at: Place) => {
    let built = await build()
    while (built?.others?.left) built = await build()
    if (!built?.ok) {
      showToast('Fix the problems first, then rename it')
      return
    }
    const plan = planRename(project, built, at)
    if (typeof plan === 'string') showToast(plan, 4000)
    else setRenaming({ plan, project, built })
  }
  /** Rename for real only if the program stays the same. */
  const rename = async (to: string, unbuilt: boolean) => {
    if (!renaming) return undefined
    const { plan, project: from, built } = renaming
    const { main, options } = from
    const places = [...plan.places, ...(unbuilt ? plan.unbuilt : [])]
    const files = renamed(from.files, places, plan.name, to)
    let after: BuildResult
    try {
      after = await buildAside({ files, main, options, others: Infinity })
    } catch (e) {
      return (e as Error).message
    }
    const wrong = changed(built, after, places, plan.name, to)
    if (wrong) return wrong
    if (session.getSnapshot().project.files !== from.files)
      return 'The code has changed meanwhile. Close this and try again'
    session.update((p) => ({ ...p, files }))
    setWatches(
      watches.map((w) => ({
        ...w,
        where: renameAddress(w.where, built.symbols, after.symbols),
      })),
    )
    // What's running is the same program, so it still matches the code.
    if (c64 && !stale && !c64.viewing)
      setC64({ ...c64, files, symbols: after.symbols })
    setUses(null)
    if (buildTab === 'uses') setBuildTab('problems')
    const count = new Set(places.map((p) => p.file)).size
    showToast(
      `Renamed in ${places.length} place${places.length === 1 ? '' : 's'}${count > 1 ? `, in ${count} files` : ''}`,
      3000,
    )
    return undefined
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
                onSelect={() => {
                  saveFile(
                    `${safeFileName(project.name)}.zip`,
                    exportZip(project),
                    'application/zip',
                  )
                  if (isBuildList(project.main) && !buildScript(project))
                    showToast(
                      `There’s no build.sh in the zip: ${project.main} has a mistake in it`,
                      6000,
                    )
                }}
              >
                Whole project (.zip
                {isBuildList(project.main) && ', with a build.sh'})
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            size="sm"
            title="What this project makes: a program, cartridge, disk or tape"
            onClick={() => setDialog({ kind: 'target' })}
          >
            <Package aria-hidden="true" /> Target:{' '}
            {target.id ? targetOf(target.id).name : 'own build list'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            title={project.options || 'Options for the assembler'}
            onClick={() => setDialog({ kind: 'options' })}
          >
            <SlidersHorizontal aria-hidden="true" /> Build options
          </Button>
          <Button
            size="sm"
            title="Run (Ctrl+Enter, or F5)"
            onClick={() => void run()}
          >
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
                title="Add files from this device, or a C64-Pad project"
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
                  void readFiles(list).then(add)
                }}
              />
            </div>
            <FileTree
              project={project}
              active={active}
              broken={broken}
              assets={assets}
              onShow={(path) => void latestShow.current(path)}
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
            {assets.has(active) && (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule-soft px-3 py-1.5 text-sm">
                <AssetPicker
                  project={project}
                  active={active}
                  onPick={(path) => {
                    open(path)
                    // Looking through them: go on with the next.
                    if (c64?.viewing) void show(path)
                  }}
                />
                {!isBuildList(project.main) && (
                  <Button
                    variant="outline"
                    size="xs"
                    title={`Make ${project.main} a program that shows this`}
                    onClick={() =>
                      isStarter(project)
                        ? putInMain(active)
                        : setDialog({ kind: 'show', path: active })
                    }
                  >
                    Use in {baseName(project.main)}
                  </Button>
                )}
                <Button size="xs" onClick={() => void show(active)}>
                  <Play aria-hidden="true" className="fill-current" /> Show on
                  the C64
                </Button>
              </div>
            )}
            <div className="min-h-0 flex-1">
              {file && isText(file) ? (
                <CodeEditor
                  path={active}
                  text={file.text}
                  diagnostics={diagnostics}
                  names={{
                    known,
                    help,
                    goToDefinition: (at) => void goToDefinition(at),
                    findUses: (at) => void findUses(at),
                    rename: (at) => void startRename(at),
                    goBack,
                  }}
                  stops={{
                    lines: breakpoints[active] ?? NO_LINES,
                    live,
                    at: stopped?.file === active ? stopped.line : null,
                    onToggle: toggleBreakpoint,
                    onMove: (path, lines) =>
                      setBreakpoints({ ...breakpoints, [path]: lines }),
                  }}
                  jump={jump}
                  onChange={(path, text) =>
                    session.update((p) => setText(p, path, text))
                  }
                />
              ) : (
                file && (
                  <BinaryView
                    bytes={file.bytes}
                    onUsePad={
                      isPadFile(file.path) ? () => add([file]) : undefined
                    }
                  />
                )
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
                onJump={(to) => jumpTo(to)}
                foldersFor={(d) =>
                  d.missing ? foldersWith(project, d.missing, d.file) : []
                }
                onAddFolder={(folder) => {
                  if (
                    change((p) =>
                      setOptions(p, withLibDir(p.options ?? '', folder)),
                    )
                  )
                    showToast(`Added -libdir ${folder} to Build options`, 4000)
                }}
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
                    disk={c64.disk}
                    run={c64.run}
                    note={
                      stale && !c64.viewing
                        ? 'The code has changed since this was run. Run it again (Ctrl+Enter) to match it up.'
                        : c64.note
                    }
                    breakpoints={stopsAt}
                    symbols={c64.symbols}
                    watches={watches}
                    onWatches={setWatches}
                    onDebug={onDebug}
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

      {renaming && (
        <RenameDialog
          renaming={renaming.plan}
          onRename={rename}
          onClose={() => setRenaming(null)}
        />
      )}
      {dialog?.kind === 'target' && (
        <TargetDialog
          project={project}
          onApply={changeTarget}
          onClose={() => setDialog(null)}
        />
      )}
      {pads.length > 0 && (
        <PadDialog
          key={`${pads[0].id} ${pads.length}`}
          pad={pads[0]}
          project={project}
          onClose={() => setPads((waiting) => waiting.slice(1))}
          onApply={(fn, done, first) => {
            setPads((waiting) => waiting.slice(1))
            if (!change(fn)) return
            showToast(done, 4000)
            if (first) open(first)
          }}
        />
      )}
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
        open={dialog?.kind === 'options'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Build options"
        label="As on KickAssembler’s command line"
        placeholder="-define DEBUG -libdir lib :LIVES=5"
        allowEmpty
        initialValue={project.options ?? ''}
        check={(text) => parseBuildOptions(text).error}
        onSubmit={(text) => change((p) => setOptions(p, text))}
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
          const renamedTo = (p: Project) =>
            followRename(renameFile(p, from, name), from, cleanPath(name))
          if (!change(renamedTo)) return
          const to = cleanPath(name)
          setTabs((t) => t.map((x) => (x === from ? to : x)))
          const { [from]: moved = [], ...others } = breakpoints
          setBreakpoints({ ...others, [to]: moved })
          if (chosen === from) setChosen(to)
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'show'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Replace what’s in ${project.main}?`}
        description="It becomes a program that shows this, instead of the code that’s there now. Undo (Ctrl+Z) in that file brings it back, until you leave this page."
        confirmLabel="Replace"
        onConfirm={() => dialog?.kind === 'show' && putInMain(dialog.path)}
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

/** The C64-Pad assets, to go from one to another. */
function AssetPicker({
  project,
  active,
  onPick,
}: {
  project: Project
  active: string
  onPick: (path: string) => void
}) {
  const { files } = project
  const pads = useMemo(() => readAssets({ files }), [files])
  const kinds = { map: 'Maps', charset: 'Charsets', sprites: 'Sprites' }
  const all = pads.flatMap((p) => p.assets)
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground">
      <span className="shrink-0">From C64-Pad</span>
      <select
        aria-label="C64-Pad asset"
        className="h-6 max-w-64 min-w-0 rounded border border-input bg-paper px-1 text-foreground"
        value={active}
        onChange={(e) => onPick(e.target.value)}
      >
        {Object.entries(kinds).map(([kind, title]) => {
          const group = all.filter((a) => a.asset.kind === kind)
          return (
            group.length > 0 && (
              <optgroup key={kind} label={title}>
                {group.map(({ asset, files: [asm] }) => (
                  <option key={asm.path} value={asm.path}>
                    {asset.name}
                  </option>
                ))}
              </optgroup>
            )
          )
        })}
      </select>
    </label>
  )
}

/** The start of a binary file, as a hex dump. */
function BinaryView({
  bytes,
  onUsePad,
}: {
  bytes: Uint8Array
  /** For a C64-Pad project: turn it into files for code. */
  onUsePad?: () => void
}) {
  const rows = Math.min(256, Math.ceil(bytes.length / 16))
  if (onUsePad)
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-muted-foreground">
          A C64-Pad project. Code can use its sprites, charsets and maps once
          they are source files.
        </p>
        <Button size="sm" onClick={onUsePad}>
          Choose what to use
        </Button>
      </div>
    )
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
