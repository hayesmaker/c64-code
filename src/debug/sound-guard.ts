import type { Core } from './machine'

/** The parts of c64-ready's C64Emulator used here. */
export interface SoundSource {
  tick: (ms?: number) => void
  getSidBuffer: () => Float32Array | null
}

/** Samples the emulator hands over at a time. */
const SAMPLES = 4096
/** Run this much too long rather than leave the buffer a little short. */
const MARGIN = 3

/**
 * Keep sound from running the program behind the debugger's back.
 *
 * The browser asks for sound several times a second, and if the C64 hasn't
 * made enough of it yet, the core runs the program until it has: even when
 * it's stopped, and straight past breakpoints. So a stopped C64 gives silence
 * here, and one with breakpoints first runs the time that's missing in the
 * way that heeds them.
 */
export function guardSound(
  emulator: SoundSource,
  core: Core,
  armed: () => boolean,
  sampleRate: () => number,
) {
  const tick = emulator.tick.bind(emulator)
  const read = emulator.getSidBuffer.bind(emulator)
  /** Milliseconds run since sound was last taken. */
  let ran = 0

  emulator.tick = (ms = 0) => {
    if (core.debugger_isRunning()) ran += ms
    tick(ms)
  }
  emulator.getSidBuffer = () => {
    if (core.debugger_isRunning() && armed()) {
      const missing = (SAMPLES / sampleRate()) * 1000 + MARGIN - ran
      if (missing > 0) core.debugger_update(missing)
    }
    // Silence, not nothing: without an answer the browser stops asking.
    if (!core.debugger_isRunning()) return new Float32Array(SAMPLES)
    ran = 0
    return read()
  }
}
