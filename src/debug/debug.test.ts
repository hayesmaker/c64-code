import { describe, expect, it } from 'vitest'
import { BASIC_RUN, Machine } from './machine'
import { SourceMap, toggle } from './source-map'
import { disassemble } from './disassemble'
import { parseAddress } from './address'
import { guardSound } from './sound-guard'
import { buildProject, runnable } from '@/asm/build'
import { runPrg } from '@/emulator/run-prg'
import type { Status, Watch } from './machine'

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

describe('watches', () => {
  const at = (address: number, when: Watch['when']): Watch => ({
    address,
    when,
  })

  it('stops just after a change, not for the same value', async () => {
    const { m, act } = await debug(`
start: sei
 lda #0
 sta $c000
 nop // stop
 sta $c000
 lda #7
 sta $c000
 nop
 inc $c000
 iny
 jmp *
`)
    m.setWatches([at(0xc000, 'change')])
    expect(m.slow).toBe(false)
    expect(act('resume')).toBe('nop')
    expect(m.hit).toEqual({
      address: 0xc000,
      when: 'change',
      before: 0,
      after: 7,
    })
    expect(act('resume')).toBe('iny')
    expect(m.hit).toMatchObject({ before: 7, after: 8 })
  }, 20_000)

  it('stops just before a read, however it is done', async () => {
    const { m, act } = await debug(`
start: sei
 lda #<$c000
 sta $fb
 lda #>$c000
 sta $fc
 ldx #3
 ldy #0
 nop // stop
 sta $c000
 lda $c001
 lda $c000
 lda $bffd,x
 lda ($fb),y
 inc $c000
 cmp $c000
 jmp *
`)
    m.setWatches([at(0xc000, 'read')])
    expect(m.slow).toBe(true)
    for (const line of [
      'lda $c000',
      'lda $bffd,x',
      'lda ($fb),y',
      'inc $c000',
      'cmp $c000',
    ]) {
      expect(act('resume')).toBe(line)
      expect(m.hit).toEqual({ address: 0xc000, when: 'read' })
    }
  }, 20_000)

  it('stops just before a write, even of the same value, and in the stack', async () => {
    const { m, act } = await debug(`
start: sei
 ldx #$ff
 txs
 lda #0 // stop
 sta $d400
 sta $d400
 lda $d400
 asl $d400
 pha
 jsr sub
 jmp *
sub: rts
`)
    m.setWatches([at(0xd400, 'write'), at(0x1fe, 'write'), at(0x1fe, 'read')])
    expect(act('resume')).toBe('sta $d400')
    expect(act('resume')).toBe('sta $d400')
    expect(act('resume')).toBe('asl $d400')
    expect(act('resume')).toBe('jsr sub')
    expect(m.hit?.when).toBe('write')
    expect(act('resume')).toBe('sub: rts')
    expect(m.hit?.when).toBe('read')
  }, 20_000)

  it('stops inside what is stepped over, and heeds breakpoints meanwhile', async () => {
    const { m, act } = await debug(`
start: sei
 jsr sub // stop
 nop
 jmp *
sub: ldx #0
 dex
 bne *-1
 iny // stop
 lda $c000
 inc $c001
 rts
`)
    m.setWatches([at(0xc000, 'read')])
    expect(act('stepOver')).toBe('iny')
    expect(m.hit).toBeUndefined()
    expect(act('stepOut')).toBe('lda $c000')
    m.setWatches([at(0xc001, 'change')])
    expect(act('stepOut')).toBe('rts')
    expect(m.hit?.address).toBe(0xc001)
    expect(act('stepOut')).toBe('nop')
    expect(m.hit).toBeUndefined()
  }, 20_000)

  it('doesn’t mistake ROM coming into view for a change', async () => {
    const { m, act } = await debug(`
start: sei
 ldx #$35
 ldy #$37
 lda #1
 stx $01 // stop
 sty $01
 stx $01
 sta $e000
 nop
 jmp *
`)
    m.write(0xe000, 5)
    m.setWatches([at(0xe000, 'change')])
    expect(act('resume')).toBe('nop')
    expect(m.hit).toMatchObject({ before: 5, after: 1 })
  }, 20_000)

  it('waits for the program to start', async () => {
    const { program } = buildProject({
      main: 'a.asm',
      files: [
        {
          path: 'a.asm',
          text: 'BasicUpstart2(start)\n*=$1000\nstart: sei\n ldx #0\n lda #9\n sta there\n nop\n jmp *\nthere: .byte 1\n',
        },
      ],
    })
    let machine: Machine | undefined
    const seen: Array<Status> = []
    const c64 = await runPrg(program?.bytes ?? new Uint8Array(), (c) => {
      machine = new Machine(c, (s) => seen.push(s))
      machine.watchFrom(BASIC_RUN)
      // Changed over and over by the KERNAL and BASIC before that
      machine.setWatches([at(0x100c, 'change'), at(0x7a, 'write')])
      machine.setWatches([at(0x100c, 'change')])
    })
    const m = machine as unknown as Machine
    for (let i = 0; i < 400 && !m.hit; i++) {
      c64.core.debugger_update(20)
      m.poll()
    }
    expect(m.hit).toMatchObject({ before: 1, after: 9 })
    expect(seen).toEqual(['paused'])
  }, 20_000)

  it('can be added and taken away while it runs', async () => {
    const { m } = await debug(`
start: sei
 nop // stop
loop: lda $c000
 jmp loop
`)
    m.setBreakpoints([])
    m.resume()
    const go = () => {
      for (let i = 0; i < 20 && m.status === 'running'; i++) {
        core.debugger_update(20)
        m.poll()
      }
    }
    go()
    m.setWatches([at(0xc001, 'read')])
    expect(m.crawling).toBe(true)
    go()
    expect(m.status).toBe('running')
    m.setWatches([])
    expect(m.crawling).toBe(false)
    expect(core.debugger_isRunning()).toBeTruthy()
    m.setWatches([at(0xc000, 'read')])
    go()
    expect(m.hit).toMatchObject({ address: 0xc000 })
  }, 20_000)
})

describe('changing what the program has', () => {
  it('sets registers, flags, memory and where it goes next', async () => {
    const { m, act, symbols } = await debug(`
start: sei
 lda #1 // stop
 beq skipped
 nop
 sta $c000
 stx $c001
 sty $c002
 nop
skipped: jmp *
`)
    act('stepInto')
    m.setFlag('Z', false)
    m.set('a', 0x55)
    m.set('x', 0x66)
    m.set('y', 0x77)
    expect(m.registers()).toMatchObject({ a: 0x55, x: 0x66, y: 0x77 })
    expect(act('stepInto')).toBe('nop')
    act('stepInto')
    act('stepInto')
    act('stepInto')
    act('stepInto')
    expect([0, 1, 2].map((i) => m.read(0xc000 + i))).toEqual([0x55, 0x66, 0x77])
    m.write(0xc000, 0x12)
    expect(m.read(0xc000)).toBe(0x12)
    const start = symbols.find((s) => s.name === 'start')?.value ?? 0
    m.set('pc', start)
    expect(act('stepInto')).toBe('lda #1')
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
  it('never lets reading sound run the program, once armed', async () => {
    const r = buildProject({
      main: 'a.asm',
      files: [
        {
          path: 'a.asm',
          text: `BasicUpstart2(start)
*=$1000
start: sei
loop: inc $c000
 bne loop
 inc $c001
 jmp loop
`,
        },
      ],
    })
    let isArmed = false
    let sneaked = 0
    let reads = 0
    let tick = (_: number) => undefined as unknown
    let sound = () => undefined as unknown
    let setRate = (_: number) => undefined as unknown
    const c64 = await runPrg(r.program?.bytes ?? new Uint8Array(), (c, e) => {
      const read = e.getSidBuffer.bind(e)
      const where = () =>
        [c.c64_getPC(), c.c64_ramRead(0xc000), c.c64_ramRead(0xc001)].join()
      e.getSidBuffer = () => {
        const before = where()
        const out = read()
        if (isArmed) reads++
        if (isArmed && where() !== before) sneaked++
        return out
      }
      guardSound(
        e,
        c,
        () => isArmed,
        () => 44100,
      )
      ;(e as unknown as { start: () => void }).start()
      tick = (ms) => e.tick(ms)
      sound = () => e.getSidBuffer()
      setRate = (hz) => e.setSampleRate(hz)
    })
    for (let i = 0; i < 40; i++) tick(16.7)
    // The same "random" numbers every time
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let round = 0; round < 60; round++) {
      isArmed = random() < 0.7
      const frame = [16.7, 16, 33.4, 60, 150][Math.floor(random() * 5)]
      const between = 1 + Math.floor(random() * 12)
      if (random() < 0.1) setRate(44100)
      // Sometimes nobody asks for sound for a while
      if (random() < 0.3) for (let i = 0; i < random() * 90; i++) tick(frame)
      for (let i = 0; i < 20; i++) {
        tick(frame)
        if (i % between === 0) sound()
      }
    }
    expect(reads).toBeGreaterThan(100)
    expect(sneaked).toBe(0)
    expect(c64.core.debugger_isRunning()).toBeTruthy()
  }, 20_000)

  // As in a browser: frames, and now and then a request for sound.
  const play = async (sourceText: string, frames: number, ms = 16) => {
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
        run = () => emulator.tick(ms)
        sound = () => emulator.getSidBuffer()
      },
    )
    for (let i = 0; i < frames; i++) {
      run()
      if (i % 3 === 0) sound()
    }
    return { c64, sound, m: machine as unknown as Machine, stop }
  }

  it.each([
    [1, 16],
    [2, 16],
    [3, 16.67],
    [4, 16.67],
    [5, 33.3],
    [1, 60],
    [2, 60],
    [3, 90],
    [4, 90],
    [5, 150],
  ])(
    'doesn’t run past a breakpoint met only once (%i, frames of %i ms)',
    async (delay, ms) => {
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
        ms,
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
