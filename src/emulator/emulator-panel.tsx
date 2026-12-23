import { useEffect, useMemo, useRef, useState } from 'react'
import { C64Player, CanvasRenderer } from 'c64-ready'
import {
  Bug,
  Gamepad2,
  Keyboard,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { isCartridge } from '@/asm/build'
import { DebugPanel } from '@/debug/debug-panel'
import { BASIC_RUN, Machine } from '@/debug/machine'
import { parseAddress } from '@/debug/address'
import { guardSound } from '@/debug/sound-guard'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AsmSymbol } from '@/asm/types'
import type { Core, Status } from '@/debug/machine'
import type { SavedWatch } from '@/debug/use-watches'
import type { SoundSource } from '@/debug/sound-guard'

const BASE = import.meta.env.BASE_URL
const WASM_URL = `${BASE}c64/c64.wasm`
const WORKLET_URL = `${BASE}c64/audio-worklet-processor.js`

/** What the debugger needs of c64-ready's player, which keeps it private. */
interface Emulator extends SoundSource {
  wasm: { exports: Core | null }
  onFrame?: (frame: unknown) => void
  getFrameBuffer: () => unknown
  loadGame: (game: { type: 'd64'; data: Uint8Array }) => void
  ramWrite: (address: number, value: number) => void
}
/** Where the KERNAL keeps the number of the drive it last used. */
const LAST_DRIVE = 0xba
/** Milliseconds that a 1541 takes to start up: 1200, and some to spare. */
const DRIVE_READY = 1500
const emulatorOf = (player: C64Player) =>
  (player as unknown as { emulator: Emulator | null }).emulator

/**
 * c64-ready puts its progress bar after the canvas, as wide as the window.
 * This lays it over the screen instead. Its styles aren't in a layer, so these
 * have to be important.
 */
const LOADER =
  '[&_.c64-loader]:absolute! [&_.c64-loader]:inset-x-6 [&_.c64-loader]:top-6 [&_.c64-loader]:m-0! [&_.c64-loader]:w-auto! [&_.c64-loader]:break-words'

/** Resolves when the last player has been destroyed. */
let teardown: Promise<void> = Promise.resolve()

/**
 * The C64 beside the code (c64-ready). Each run uses a fresh player, the
 * reliable way to autostart a new PRG. It hears the keyboard whenever the
 * cursor isn't in the editor or another text field.
 */
export function EmulatorPanel({
  prg,
  disk,
  run,
  note,
  breakpoints,
  symbols,
  watches: saved,
  onWatches,
  onDebug,
  onRestart,
  onClose,
}: {
  /** A PRG, or a cartridge (.crt). */
  prg: Uint8Array
  /** A .d64 for drive 8, that the PRG is from. */
  disk?: Uint8Array
  /** Goes up by one for each run. */
  run: number
  note?: string
  /** Addresses to stop at. */
  breakpoints: Array<number>
  /** Names in the program that's running. */
  symbols: Array<AsmSymbol>
  /** Memory to stop for. */
  watches: Array<SavedWatch>
  onWatches: (watches: Array<SavedWatch>) => void
  /** The C64 has stopped, stepped or carried on; undefined when it's gone. */
  onDebug: (machine: Machine | undefined) => void
  onRestart: () => void
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const playerRef = useRef<C64Player | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(false)
  const [joystick, setJoystick] = useState(false)
  const [machine, setMachine] = useState<Machine>()
  const [debug, setDebug] = useState<{ status: Status; version: number }>({
    status: 'running',
    version: 0,
  })
  const [debugging, setDebugging] = useState(false)
  const paused = debug.status === 'paused'
  const watches = useMemo(
    () =>
      saved.flatMap(({ where, when }) => {
        const address = parseAddress(where, symbols)
        return address === undefined ? [] : [{ address, when }]
      }),
    [saved, symbols],
  )
  const latest = useRef({ sound, joystick, breakpoints, watches, onDebug })
  latest.current = { sound, joystick, breakpoints, watches, onDebug }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const state = { cancelled: false }
    const stopped = () => state.cancelled
    let player: C64Player | null = null
    let frame = 0
    let attached: Machine | undefined
    /** A cartridge starts at once; a PRG when BASIC gets to RUN. */
    const cartridge = isCartridge(prg)
    let started = false
    // The program starts before player.start() is done, and may meet a
    // breakpoint at once: so look for the emulator itself, every frame.
    const watch = () => {
      frame = requestAnimationFrame(watch)
      if (attached) {
        // As if it had been loaded from the disk: programs look here for more
        if (disk && !playerRef.current && player)
          emulatorOf(player)?.ramWrite(LAST_DRIVE, 8)
        attached.poll()
        // The player has no pictures when it isn't the one running it.
        const running = player && attached.crawling && emulatorOf(player)
        if (running) running.onFrame?.(running.getFrameBuffer())
        return
      }
      const emulator = player && emulatorOf(player)
      const core = emulator?.wasm.exports
      if (!core) return
      if (disk) {
        emulator.loadGame({ type: 'd64', data: disk })
        // A program that loads something before the drive is ready waits for
        // ever: so get this part over with, before RUN
        core.debugger_play()
        for (let ms = 0; ms < DRIVE_READY; ms += 20) core.debugger_update(20)
      }
      const m = new Machine(core, (status) => {
        setDebug((d) => ({ status, version: d.version + 1 }))
        if (status === 'paused') {
          // The picture as far as it's drawn
          emulator.onFrame?.(emulator.getFrameBuffer())
          setDebugging(true)
        }
        latest.current.onDebug(m)
      })
      m.setBreakpoints(latest.current.breakpoints)
      if (!started) m.watchFrom(cartridge ? undefined : BASIC_RUN)
      m.setWatches(latest.current.watches)
      guardSound(
        emulator,
        core,
        () => m.armed,
        () => player?.audio.sampleRate || 44100,
      )
      attached = m
      setMachine(m)
      latest.current.onDebug(m)
    }
    frame = requestAnimationFrame(watch)
    // Start on the next tick: React StrictMode (dev) mounts, unmounts and
    // remounts at once, and two players on one canvas freeze each other.
    // Each start also waits for the previous player to be torn down.
    const timer = setTimeout(() => {
      void teardown.then(async () => {
        if (stopped()) return
        const renderer = new CanvasRenderer(canvas)
        player = new C64Player({
          wasmUrl: WASM_URL,
          gameUrl: 'null',
          gameData: prg,
          gameType: cartridge ? 'crt' : 'prg',
          gameSource: 'program',
          renderer,
          audio: { workletUrl: WORKLET_URL },
          onProgress: (pct, label) => {
            renderer.setProgress(pct, label)
            if (pct >= 100) renderer.hideLoader(300)
          },
        })
        setError(null)
        try {
          await player.start()
          if (stopped()) return
          playerRef.current = player
          if (cartridge) {
            started = true
            attached?.startWatching()
          }
          player.setInputMode(latest.current.joystick ? 'mixed' : 'keyboard')
          player.audio.setMuted(!latest.current.sound)
        } catch (e) {
          if (stopped()) return
          renderer.setError(String(e))
          setError(String(e))
        }
      })
    }, 0)
    canvas.focus()
    return () => {
      state.cancelled = true
      playerRef.current = null
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      // One that failed would stay, under the next one
      canvas.parentElement
        ?.querySelectorAll('.c64-loader')
        .forEach((el) => el.remove())
      setMachine(undefined)
      setDebug((d) => ({ status: 'running', version: d.version + 1 }))
      latest.current.onDebug(undefined)
      const p = player
      if (p) teardown = teardown.then(() => p.destroy()).catch(() => undefined)
    }
  }, [prg, disk, run])

  useEffect(() => machine?.setBreakpoints(breakpoints), [machine, breakpoints])
  useEffect(() => machine?.setWatches(watches), [machine, watches])

  useEffect(() => {
    playerRef.current?.audio.setMuted(!sound)
  }, [sound])

  return (
    <section
      aria-label="C64"
      className="flex h-full min-h-0 flex-col border-l border-rule"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-rule-soft px-2">
        <span className="flex-1 truncate text-sm font-medium">C64</span>
        <Button
          variant="ghost"
          size="icon-sm"
          title={paused ? 'Continue (F5)' : 'Pause (F5 in the code)'}
          aria-label={paused ? 'Continue' : 'Pause'}
          disabled={!machine}
          onClick={() => {
            if (paused) machine?.resume()
            else machine?.pause()
            if (paused) canvasRef.current?.focus()
          }}
        >
          {paused ? <Play /> : <Pause />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Registers and memory"
          aria-label="Registers and memory"
          aria-pressed={debugging}
          onClick={() => setDebugging(!debugging)}
        >
          <Bug />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title={
            joystick
              ? 'Arrow keys and Ctrl are joystick 2. Switch to keyboard only'
              : 'All keys go to the C64 keyboard. Switch arrows and Ctrl to joystick 2'
          }
          aria-label="Arrow keys are the joystick"
          aria-pressed={joystick}
          onClick={() => {
            playerRef.current?.setInputMode(joystick ? 'keyboard' : 'mixed')
            setJoystick(!joystick)
            canvasRef.current?.focus()
          }}
        >
          {joystick ? <Gamepad2 /> : <Keyboard />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title={sound ? 'Turn sound off' : 'Turn sound on'}
          aria-label="Sound"
          aria-pressed={sound}
          onClick={() => {
            setSound(!sound)
            canvasRef.current?.focus()
          }}
        >
          {sound ? <Volume2 /> : <VolumeX />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Start again"
          aria-label="Start again"
          onClick={onRestart}
        >
          <RotateCcw />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Close the C64"
          aria-label="Close the C64"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div
        className={cn(
          'relative flex min-h-0 flex-col items-center overflow-hidden bg-black/90 p-2',
          LOADER,
          debugging ? 'max-h-[45%] shrink-0' : 'flex-1',
        )}
      >
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label="C64 screen"
          className="min-h-0 w-full object-contain outline-none [image-rendering:pixelated] focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => e.currentTarget.focus()}
        />
      </div>
      {debugging && machine && (
        <DebugPanel
          machine={machine}
          status={debug.status}
          version={debug.version}
          symbols={symbols}
          watches={saved}
          onWatches={onWatches}
        />
      )}
      {(error ?? note) && (
        <p
          className={
            error
              ? 'border-t border-rule-soft px-3 py-2 text-xs text-destructive'
              : 'border-t border-rule-soft px-3 py-2 text-xs text-muted-foreground'
          }
        >
          {error ?? note}
        </p>
      )}
    </section>
  )
}
