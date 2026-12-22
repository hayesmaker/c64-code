import { describe, expect, it } from 'vitest'
import { Machine } from './machine'
import { SourceMap, toggle } from './source-map'
import { disassemble } from './disassemble'
import { parseAddress } from './address'
import { guardSound } from './sound-guard'
import { buildProject, runnable } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import type { Status } from './machine'

/** Run source with breakpoints on lines marked `// stop`, and wait for one. */
async function debug(source: string) {
  const text = `BasicUpstart2(start)\n*=$1000\n${source}`
  const r = buildProject({ main: 'a.asm', files: [{ path: 'a.asm', text }] })
  expect(r.diagnostics).toEqual([])
  const map = new SourceMap(r.lines)
  const lines = text
    .split('\n')
    .flatMap((l, i) => (l.includes('// stop') ? [i + 1] : []))
  const seen: Array<Status> = []
  let machine: Machine | undefined
  await runPrg(runnable(r.program?.bytes ?? new Uint8Array()).prg, (core) => {
    machine = new Machine(core, (s) => seen.push(s))
    machine.setBreakpoints(map.addresses({ 'a.asm': lines }))
  }).then((c64) => {
    core = c64.core
  })
  const m = machine as unknown as Machine
  const settle = () => {
    for (let i = 0; i < 400; i++) {
      m.poll()
      if (m.status === 'paused') return
      core.debugger_update(20)
    }
    throw new Error('never stopped')
  }
  settle()
  /** The source line it is stopped at. */
  const at = () => {
    const place = map.place(m.registers().pc)
    return (
      place &&
      text
        .split('\n')
        [place.line - 1].replace(/\/\/.*/, '')
        .trim()
    )
  }
  const act = (what: 'stepInto' | 'stepOver' | 'stepOut' | 'resume') => {
    m[what]()
    settle()
    return at()
  }
  return { m, map, at, act, seen, symbols: r.symbols }
}
let core: Awaited<ReturnType<typeof runPrg>>['core']

describe('Machine', () => {
  it('stops before a line, and shows the registers', async () => {
    const { m, at, act } = await debug(`
start: sei
 lda #$80
 ldx #3
 ldy #4
 sec
 sta $c000 // stop
 inc $c000
 jmp *
`)
    expect(at()).toBe('sta $c000')
    expect(m.registers()).toMatchObject({ a: 0x80, x: 3, y: 4 })
    expect(m.registers().flags).toMatchObject({ C: true, I: true, D: false })
    act('stepInto')
    expect(m.read(0xc000)).toBe(0x80)
    act('stepInto')
    expect(m.read(0xc000)).toBe(0x81)
  }, 20_000)

  it('steps into, over and out of subroutines', async () => {
    const { act } = await debug(`
start: sei
 jsr outer // stop
 nop
 jmp *
outer: pha
 jsr inner
 pla
 rts
inner: ldx #0
 dex
 bne *-1
 rts
`)
    expect(act('stepInto')).toBe('outer: pha')
    expect(act('stepInto')).toBe('jsr inner')
    expect(act('stepOver')).toBe('pla')
    // The A pushed before is still to be pulled
    expect(act('stepOut')).toBe('nop')
  }, 20_000)

  it('steps out from after a push', async () => {
    const { act } = await debug(`
start: sei
 jsr outer
 nop
 jmp *
outer: pha
 lda #1 // stop
 pla
 rts
`)
    expect(act('stepOut')).toBe('nop')
  }, 20_000)

  it('steps over a call that calls itself', async () => {
    const { m, act } = await debug(`
start: sei
 ldx #3
 jsr down // stop
 nop
 jmp *
down: dex
 beq done
 jsr down
 inx
done: rts
`)
    expect(act('stepInto')).toBe('down: dex')
    act('stepInto')
    expect(act('stepInto')).toBe('jsr down')
    const { sp } = m.registers()
    expect(act('stepOver')).toBe('inx')
    expect(m.registers().sp).toBe(sp)
  }, 20_000)

  it('stops at a breakpoint inside what it steps over', async () => {
    const { act } = await debug(`
start: sei
 jsr sub // stop
 nop
 jmp *
sub: nop
 inx // stop
 rts
`)
    expect(act('stepOver')).toBe('inx')
    expect(act('stepOut')).toBe('nop')
  }, 20_000)

  it('is not thrown into interrupts while stepping', async () => {
    const { act } = await debug(`
start: cli
loop: inx // stop
 nop
 iny
 jmp loop
`)
    // A few thousand steps: the KERNAL's interrupt comes many times.
    const order = ['nop', 'iny', 'jmp loop', 'loop: inx']
    for (let i = 0; i < 6000; i++)
      if (act('stepInto') !== order[i % 4]) throw new Error(`lost at ${i}`)
  }, 30_000)

  it('stops in an interrupt that has a breakpoint', async () => {
    const { act } = await debug(`
start: sei
 lda #<irq
 sta $0314
 lda #>irq
 sta $0315
 cli
loop: jmp loop
irq: inc $c000 // stop
 jmp $ea31
`)
    expect(act('stepOut')).toBe('loop: jmp loop')
    expect(act('resume')).toBe('irq: inc $c000')
  }, 20_000)

  it('pauses between instructions and carries on, telling each time', async () => {
    const { m, at, seen } = await debug(`
start: sei
 nop // stop
loop: inc $c000
 jmp loop
`)
    seen.length = 0
    m.setBreakpoints([])
    m.resume()
    core.debugger_update(20)
    m.poll()
    expect(m.status).toBe('running')
    m.pause()
    expect(['loop: inc $c000', 'jmp loop']).toContain(at())
    expect(seen).toEqual(['running', 'paused'])
    const { pc } = m.registers()
    core.debugger_update(20)
    expect(m.registers().pc).toBe(pc)
  }, 20_000)

  it('can give up on a step that never ends', async () => {
    const { m } = await debug(`
start: sei
 jsr sub // stop
 nop
sub: jmp *
`)
    m.stepOver()
    for (let i = 0; i < 20; i++) {
      core.debugger_update(20)
      m.poll()
    }
    expect(m.status).toBe('running')
    m.pause()
    expect(m.status).toBe('paused')
  }, 20_000)
})

describe('SourceMap', () => {
  const { lines } = buildProject({
    main: 'a.asm',
    files: [
      {
        path: 'a.asm',
        text: '*=$1000\n.macro M() {\n nop\n}\n// a comment\nhere:\n M()\n M()\n rts\n .byte 1\n',
      },
    ],
  })
  const map = new SourceMap(lines)

  it('finds a macro’s line everywhere it went', () => {
    expect(map.addresses({ 'a.asm': [3] })).toEqual([0x1000, 0x1001])
    expect(map.place(0x1001)?.line).toBe(3)
    expect(map.place(0x1003)).toBeUndefined()
  })

  it('moves a breakpoint to the next line with an instruction', () => {
    expect(map.nearest('a.asm', 5)).toBe(9)
    expect(map.nearest('a.asm', 9)).toBe(9)
    expect(map.nearest('a.asm', 10)).toBeUndefined()
  })

  it('puts breakpoints on and off', () => {
    const on = toggle({ 'a.asm': [9] }, 'a.asm', 3)
    expect(on).toEqual({ 'a.asm': [3, 9] })
    expect(toggle(on, 'a.asm', 9)).toEqual({ 'a.asm': [3] })
  })
})

describe('disassemble', () => {
  it('reads back what the assembler wrote', () => {
    const source = [
      'lda #$01',
      'lda ($fb),y',
      'sta $d020,x',
      'nop',
      'jmp ($0314)',
      'bne $100a',
      'jsr $ffd2',
    ]
    const r = buildProject({
      main: 'a.asm',
      files: [{ path: 'a.asm', text: `*=$1000\n${source.join('\n')}\n` }],
    })
    const read = (a: number) => r.prg?.[a - 0x1000 + 2] ?? 0
    const got = disassemble(read, 0x1000, 7, (a) =>
      a === 0xffd2 ? 'CHROUT' : undefined,
    )
    expect(got.map((l) => l.text)).toEqual([
      ...source.slice(0, 6),
      'jsr CHROUT',
    ])
  })
})

describe('parseAddress', () => {
  const symbols = [{ name: 'screen', kind: 'label' as const, value: 0x400 }]
  it.each([
    ['$d020', 0xd020],
    ['d020', 0xd020],
    ['0xD020', 0xd020],
    ['1024', 1024],
    ['screen', 0x400],
    ['screen + 40', 0x428],
    ['screen-1', 0x3ff],
    ['nothere', undefined],
    ['$12345', undefined],
    ['', undefined],
  ])('reads %s', (typed, want) =>
    expect(parseAddress(typed, symbols)).toBe(want),
  )
})

describe('guardSound', () => {
  // As in a browser: frames, and now and then a request for sound.
  const play = async (sourceText: string, frames: number) => {
    const r = buildProject({
      main: 'a.asm',
      files: [{ path: 'a.asm', text: sourceText }],
    })
    const stop = r.symbols.find((s) => s.name === 'stop')?.value ?? 0
    let run = () => undefined as unknown
    let sound = run
    let machine: Machine | undefined
    const c64 = await runPrg(
      r.program?.bytes ?? new Uint8Array(),
      (c, emulator) => {
        const m = new Machine(c)
        machine = m
        m.setBreakpoints([stop])
        guardSound(
          emulator,
          c,
          () => m.armed,
          () => 44100,
        )
        ;(emulator as unknown as { start: () => void }).start()
        run = () => emulator.tick(16)
        sound = () => emulator.getSidBuffer()
      },
    )
    for (let i = 0; i < frames; i++) {
      run()
      if (i % 3 === 0) sound()
    }
    return { c64, sound, m: machine as unknown as Machine, stop }
  }

  it.each([1, 2, 3, 4, 5])(
    'doesn’t run past a breakpoint met only once (%i)',
    async (delay) => {
      const { c64, sound, m, stop } = await play(
        `BasicUpstart2(start)
*=$1000
start: sei
 ldy #${delay}
wait: dex
 bne wait
 dec $c000
 bne wait
 dey
 bne wait
stop: inc $d020
 jmp *
`,
        400,
      )
      expect(m.status).toBe('paused')
      expect(m.registers().pc).toBe(stop)
      for (let i = 0; i < 5; i++) sound()
      expect(m.registers().pc).toBe(stop)
      m.stepInto()
      expect(m.registers().pc).toBe(stop + 3)
      for (let i = 0; i < 5; i++) sound()
      expect(m.registers().pc).toBe(stop + 3)
      expect(c64.core.debugger_isRunning()).toBeFalsy()
    },
    20_000,
  )
})
