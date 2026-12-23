import { readFileSync } from 'node:fs'
import { C64Headless } from 'c64-ready/headless'
import { isCartridge } from '@/asm/build'
import type { Core } from '@/debug/machine'
import type { SoundSource } from '@/debug/sound-guard'

/** For tests: a C64 (c64-ready, without a screen) running a PRG. */
export interface TestC64 {
  ramRead: (address: number) => number
  /** Run for `n` steps of 20 ms, about a frame each. */
  frames: (n: number) => void
  /** Hold a joystick port 2 direction (1 up, 2 down, 4 left, 8 right). */
  joystick: (direction: number, held: boolean) => void
  /** The emulator core itself, for the debugger. */
  core: Core
  /** The 320 × 200 screen (no border), as 0xBBGGRR per pixel. */
  screen: () => Uint32Array
}

interface Emulator extends SoundSource {
  ramRead: (address: number) => number
  ramWrite: (address: number, value: number) => void
  joystickPush: (port: number, direction: number) => void
  joystickRelease: (port: number, direction: number) => void
  wasm: { exports: Core }
  getFrameBuffer: () => { width: number; height: number; data: Uint8Array }
}

/** Start a PRG as a user would, or a cartridge, and let it run for a few seconds. */
export async function runPrg(
  prg: Uint8Array,
  /**
   * For the debugger: called just before RUN, and then nothing runs until
   * `core` is told to. (`frames` would carry on past breakpoints.)
   */
  debug?: (core: Core, emulator: SoundSource) => void,
): Promise<TestC64> {
  // Node's fetch can't read files: hand the WASM over as a data: URL.
  const wasm = readFileSync('node_modules/c64-ready/public/c64.wasm')
  const c64 = new C64Headless(
    `data:application/wasm;base64,${wasm.toString('base64')}`,
  )
  await c64.init()
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) c64.stepAndCapture(20)
  }
  frames(150) // boot to READY.
  const cartridge = isCartridge(prg)
  await c64.loadGame({ type: cartridge ? 'crt' : 'prg', data: prg })
  const emulator = (c64 as unknown as { emulator: Emulator }).emulator
  // Type RUN: the keyboard buffer at $0277, its length at $c6.
  if (!cartridge) {
    ;[...'RUN\r'].forEach((ch, i) =>
      emulator.ramWrite(0x277 + i, ch.charCodeAt(0)),
    )
    emulator.ramWrite(0xc6, 4)
  }
  if (debug) debug(emulator.wasm.exports, emulator)
  else frames(150)
  return {
    ramRead: (address) => emulator.ramRead(address),
    core: emulator.wasm.exports,
    frames,
    joystick: (direction, held) =>
      held
        ? emulator.joystickPush(2, direction)
        : emulator.joystickRelease(2, direction),
    screen: () => {
      const { width, height, data } = emulator.getFrameBuffer()
      const left = (width - 320) / 2
      const top = (height - 200) / 2
      return Uint32Array.from({ length: 320 * 200 }, (_, i) => {
        const o = ((top + Math.floor(i / 320)) * width + left + (i % 320)) * 4
        return data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)
      })
    },
  }
}
