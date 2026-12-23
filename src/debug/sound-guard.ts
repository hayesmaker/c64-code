import type { Core } from './machine'

/** The parts of c64-ready's C64Emulator used here. */
export interface SoundSource {
  tick: (ms?: number) => void
  getSidBuffer: () => Float32Array | null
  setSampleRate: (hz: number) => void
}

/** Samples the emulator hands over at a time. */
const SAMPLES = 4096
/** Have this many milliseconds more than needed, to be on the safe side. */
const MARGIN = 3
/** `debugger_update` runs whole milliseconds, and never more than this. */
const LONGEST = 40
/** Milliseconds run at a time to fill the buffer. */
const CHUNK = 20
/** The core has three buffers. With more than this waiting, it loses count. */
const MOST = 2.4

/**
 * Keep sound from running the program behind the debugger's back.
 *
 * The browser asks for sound several times a second, and if the C64 hasn't
 * filled the next buffer yet, the core runs the program until it has: even
 * when it's stopped, and straight past breakpoints. So a stopped C64 gives
 * silence here, and one with breakpoints first runs the time that's missing in
 * the way that heeds them.
 *
 * That takes knowing how much sound is waiting. When nobody has asked for a
 * while the core has gone round its buffers, and there's no telling: then it
 * has to start on empty ones, which setting the sample rate does.
 */
export function guardSound(
  emulator: SoundSource,
  core: Core,
  armed: () => boolean,
  sampleRate: () => number,
) {
  const tick = emulator.tick.bind(emulator)
  const read = emulator.getSidBuffer.bind(emulator)
  const setRate = emulator.setSampleRate.bind(emulator)
  /** Milliseconds of sound waiting to be read; undefined if there's no telling. */
  let waiting: number | undefined
  const buffer = () => (SAMPLES / sampleRate()) * 1000
  const ran = (ms: number) => {
    if (waiting === undefined) return
    waiting += Math.min(Math.trunc(ms), LONGEST)
    if (waiting > MOST * buffer()) waiting = undefined
  }

  emulator.tick = (ms = 0) => {
    const running = core.debugger_isRunning()
    tick(ms)
    if (running) ran(ms)
  }
  emulator.setSampleRate = (hz) => {
    setRate(hz)
    waiting = 0
  }
  emulator.getSidBuffer = () => {
    if (core.debugger_isRunning() && armed()) {
      if (waiting === undefined) emulator.setSampleRate(sampleRate())
      while (
        core.debugger_isRunning() &&
        waiting !== undefined &&
        waiting < buffer() + MARGIN
      ) {
        core.debugger_update(CHUNK)
        ran(CHUNK)
      }
    }
    if (!core.debugger_isRunning()) {
      // Single steps make sound too, uncounted.
      waiting = undefined
      // Silence, not nothing: without an answer the browser stops asking.
      return new Float32Array(SAMPLES)
    }
    // Short of a buffer, the core fills it now: that's all there is then.
    if (waiting !== undefined) waiting = Math.max(0, waiting - buffer())
    return read()
  }
}
