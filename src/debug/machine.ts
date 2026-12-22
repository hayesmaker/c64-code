/** The parts of c64-ready's emulator core (its WASM exports) used here. */
export interface Core {
  debugger_play: () => void
  debugger_pause: () => void
  /** Run one instruction. */
  debugger_step: () => void
  /** Run for some milliseconds. Straight after a pause: finish the instruction. */
  debugger_update: (ms: number) => number
  debugger_isRunning: () => number
  /** Stop before the instruction at an address. */
  breakpoints_pcAdd: (address: number) => void
  breakpoints_pcClearAll: () => void
  c64_getPC: () => number
  c64_getRegA: () => number
  c64_getRegX: () => number
  c64_getRegY: () => number
  c64_getSP: () => number
  c64_getFlagN: () => number
  c64_getFlagV: () => number
  c64_getFlagD: () => number
  c64_getFlagI: () => number
  c64_getFlagZ: () => number
  c64_getFlagC: () => number
  c64_getRasterY: () => number
  /** What the CPU would read, without the side effects of reading. */
  c64_cpuReadNS: (address: number) => number
}

export interface Registers {
  pc: number
  a: number
  x: number
  y: number
  sp: number
  /** Raster line being drawn. */
  line: number
  flags: Record<'N' | 'V' | 'D' | 'I' | 'Z' | 'C', boolean>
}

export type Status = 'running' | 'paused'

const BRK = 0x00
const JSR = 0x20
const RTI = 0x40
const RTS = 0x60
/** How far instructions move the stack pointer. */
const STACK: Record<number, number> = {
  [BRK]: -3,
  [JSR]: -2,
  [RTI]: 3,
  [RTS]: 2,
  0x08: -1, // php
  0x48: -1, // pha
  0x28: 1, // plp
  0x68: 1, // pla
}
/** Instructions that set the stack pointer outright: txs, tas, las. */
const SETS_STACK = new Set([0x9a, 0x9b, 0xbb])

const signed = (byte: number) => (byte << 24) >> 24

/** Work that waits for the C64. True: carried through; false: a breakpoint. */
type Job = Generator<undefined, boolean>

/**
 * Pausing, stepping and breakpoints. The player keeps the C64 going frame by
 * frame; call `poll` as often to notice when it stops and to carry on steps
 * that take a while.
 */
export class Machine {
  private breakpoints: ReadonlySet<number> = new Set()
  private temporary: number | undefined
  private job: Job | undefined
  private last: Status = 'running'

  constructor(
    private readonly core: Core,
    /** Called after every stop, step and resumption. */
    private readonly onChange: (status: Status) => void = () => undefined,
  ) {}

  get status(): Status {
    return this.job || this.core.debugger_isRunning() ? 'running' : 'paused'
  }

  /** Whether anything is set that must not be run past. */
  get armed(): boolean {
    return this.breakpoints.size > 0 || this.temporary !== undefined
  }

  setBreakpoints(addresses: Iterable<number>) {
    this.breakpoints = new Set(addresses)
    this.arm()
  }

  pause() {
    if (this.status === 'paused') return
    this.job = undefined
    this.temporary = undefined
    this.arm()
    if (this.core.debugger_isRunning()) {
      this.core.debugger_pause()
      this.core.debugger_update(1)
    }
    this.changed()
  }

  resume() {
    if (this.status === 'running') return
    this.core.debugger_play()
    this.changed()
  }

  /** One instruction, going into subroutines. */
  stepInto() {
    this.start(() => this.single())
  }

  /** One instruction; a subroutine counts as one. */
  stepOver() {
    this.start(() => this.over())
  }

  /** On until the subroutine (or interrupt) returns. */
  stepOut() {
    this.start(() => this.out())
  }

  poll() {
    if (this.job) this.advance()
    else if (this.status !== this.last) this.changed()
  }

  read(address: number): number {
    return this.core.c64_cpuReadNS(address & 0xffff) & 0xff
  }

  registers(): Registers {
    const c = this.core
    return {
      pc: c.c64_getPC(),
      a: c.c64_getRegA() & 0xff,
      x: c.c64_getRegX() & 0xff,
      y: c.c64_getRegY() & 0xff,
      sp: c.c64_getSP() & 0xff,
      line: c.c64_getRasterY(),
      flags: {
        N: !!c.c64_getFlagN(),
        V: !!c.c64_getFlagV(),
        D: !!c.c64_getFlagD(),
        I: !!c.c64_getFlagI(),
        Z: !!c.c64_getFlagZ(),
        C: !!c.c64_getFlagC(),
      },
    }
  }

  // --- Steps ---------------------------------------------------------------

  private start(job: () => Job) {
    if (this.status === 'running') return
    this.job = job()
    this.advance()
  }

  private advance() {
    if (this.job?.next().done) {
      this.job = undefined
      this.changed()
    } else if (this.last === 'paused') this.changed()
  }

  private changed() {
    this.last = this.status
    this.onChange(this.last)
  }

  /** The core has no way to list or name breakpoints: replace the lot. */
  private arm() {
    this.core.breakpoints_pcClearAll()
    for (const a of this.breakpoints) this.core.breakpoints_pcAdd(a)
    if (this.temporary !== undefined && !this.breakpoints.has(this.temporary))
      this.core.breakpoints_pcAdd(this.temporary)
  }

  private get pc() {
    return this.core.c64_getPC()
  }

  private get sp() {
    return this.core.c64_getSP() & 0xff
  }

  /**
   * One instruction. An interrupt that arrives meanwhile is run to its end,
   * or stepping would keep landing in the KERNAL; a breakpoint inside stops.
   */
  private *single(again = true): Job {
    const { pc, sp } = this
    const op = this.read(pc)
    this.core.debugger_step()
    const moved = signed(this.sp - sp)
    const expected = STACK[op] ?? 0
    const interrupted =
      !SETS_STACK.has(op) &&
      moved !== expected &&
      (moved === -3 || moved === expected - 3)
    if (!interrupted) return true
    if (this.breakpoints.has(this.pc)) return false
    const top = this.sp
    const back =
      this.read(0x100 + ((top + 2) & 0xff)) |
      (this.read(0x100 + ((top + 3) & 0xff)) << 8)
    if (!(yield* this.until(back, (top + 3) & 0xff))) return false
    // It may have come in before the instruction rather than after it.
    if (again && this.pc === pc) return yield* this.single(false)
    return true
  }

  private *over(): Job {
    const { pc, sp } = this
    if (this.read(pc) !== JSR) return yield* this.single()
    return yield* this.until((pc + 3) & 0xffff, sp)
  }

  private *out(): Job {
    const from = this.sp
    const started = performance.now()
    let pauseAt = started + 8
    for (;;) {
      const op = this.read(this.pc)
      const last = (op === RTS || op === RTI) && signed(this.sp - from) >= 0
      if (!(yield* this.over())) return false
      if (last) return true
      if (this.breakpoints.has(this.pc)) return false
      if (performance.now() > pauseAt) {
        yield
        pauseAt = performance.now() + 8
      }
    }
  }

  /** Let the C64 run to an address with the stack as given. */
  private *until(address: number, sp: number): Job {
    this.temporary = address
    this.arm()
    try {
      for (;;) {
        this.core.debugger_play()
        do yield
        while (this.core.debugger_isRunning())
        if (this.pc === address && this.sp === sp) return true
        // A deeper call of the same code goes past the address too.
        if (this.breakpoints.has(this.pc)) return false
      }
    } finally {
      this.temporary = undefined
      this.arm()
    }
  }
}
