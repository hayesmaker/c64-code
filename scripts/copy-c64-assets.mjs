// Copy c64-ready's runtime files (emulator wasm + audio worklet) into
// public/c64/ so Vite serves them in dev and bundles them into the build
// (and so into the Android app, which must work offline).
//
// With VITE_RUN_ON_C64=0 (Run on C64 switched off, see src/edition.ts) the
// files are removed instead: the emulator, and the C64 ROMs inside it, are
// then left out of the build altogether.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const target = join(import.meta.dirname, '..', 'public', 'c64')

if (process.env.VITE_RUN_ON_C64 === '0') {
  rmSync(target, { recursive: true, force: true })
  console.log('Run on C64 is off: c64-ready assets left out')
} else {
  const require = createRequire(import.meta.url)
  const source = dirname(require.resolve('c64-ready/wasm'))
  mkdirSync(target, { recursive: true })
  for (const file of ['c64.wasm', 'audio-worklet-processor.js']) {
    copyFileSync(join(source, file), join(target, file))
  }
  console.log(`c64-ready assets copied to ${target}`)
}
