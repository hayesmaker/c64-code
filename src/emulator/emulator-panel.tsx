import { useEffect, useRef, useState } from 'react'
import { C64Player, CanvasRenderer } from 'c64-ready'
import {
  Gamepad2,
  Keyboard,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'

const BASE = import.meta.env.BASE_URL
const WASM_URL = `${BASE}c64/c64.wasm`
const WORKLET_URL = `${BASE}c64/audio-worklet-processor.js`

/** Resolves when the last player has been destroyed. */
let teardown: Promise<void> = Promise.resolve()

/**
 * The C64 beside the code (c64-ready). Each run uses a fresh player, the
 * reliable way to autostart a new PRG. It hears the keyboard whenever the
 * cursor isn't in the editor or another text field.
 */
export function EmulatorPanel({
  prg,
  run,
  note,
  onRestart,
  onClose,
}: {
  prg: Uint8Array
  /** Goes up by one for each run. */
  run: number
  note?: string
  onRestart: () => void
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const playerRef = useRef<C64Player | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(false)
  const [joystick, setJoystick] = useState(false)
  const settings = useRef({ sound, joystick })
  settings.current = { sound, joystick }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const state = { cancelled: false }
    const stopped = () => state.cancelled
    let player: C64Player | null = null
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
          gameType: 'prg',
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
          player.setInputMode(settings.current.joystick ? 'mixed' : 'keyboard')
          player.audio.setMuted(!settings.current.sound)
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
      const p = player
      if (p) teardown = teardown.then(() => p.destroy()).catch(() => undefined)
    }
  }, [prg, run])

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
            playerRef.current?.audio.setMuted(sound)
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
      <div className="flex min-h-0 flex-1 flex-col items-center bg-black/90 p-2">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label="C64 screen"
          className="max-h-full w-full object-contain outline-none [image-rendering:pixelated] focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => e.currentTarget.focus()}
        />
      </div>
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
