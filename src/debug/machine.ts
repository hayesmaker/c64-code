import { accesses } from './access'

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
  c64_cpuWrite: (address: number, value: number) => void
  c64_ramRead: (address: number) => number
  /**
   * Stop after an instruction that leaves the byte at an address, as the CPU
   * sees it, equal (0), different (1), less (2) or greater (3) than a value.
   */
  breakpoints_memoryAdd: (address: number, how: number, value: number) => void
  breakpoint_memoryRemove: (address: number, how: number, value: number) => void
  c64_setPC: (value: number) => void
  c64_setRegA: (value: number) => void
  c64_setRegX: (value: number) => void
  c64_setRegY: (value: number) => void
  c64_setFlagN: (value: number) => void
  c64_setFlagV: (value: number) => void
  c64_setFlagD: (value: number) => void
  c64_setFlagI: (value: number) => void
  c64_setFlagZ: (value: number) => void
  c64_setFlagC: (value: number) => void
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

/** The core has no way to set the stack pointer. */
export type Settable = 'pc' | 'a' | 'x' | 'y'

/** Memory to stop for. */
export interface Watch {
  address: number
  /** Changed: just after. Read or written: just before. */
  when: 'change' | 'read' | 'write'
}

/** The watch that stopped the program. */
export type Hit = Watch & { before?: number; after?: number }

/** Where BASIC's RUN begins: a program is loaded, and about to start. */
export const BASIC_RUN = 0xa871

/** `!=` for the core's memory breakpoints. */
const DIFFERS = 1
/** Milliseconds of single instructions at a time, to leave some for the page. */
const BUDGET = 11
/** Milliseconds a raster line takes: 63 cycles at 985 kHz. */
const LINE = 63 / 985.248
const LINES = 312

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
  private watches: Array<Watch> = []
  /** What watched addresses held, as the CPU saw them and in RAM. */
  private readonly held = new Map<number, { seen: number; ram: number }>()
  /** Memory breakpoints in the core: removing one takes all it was made of. */
  private inCore: Array<[number, number, number]> = []
  /** Watches wait until the program gets here. */
  private waitsFor: number | undefined
  private waiting = false
  /** The watch that stopped it, while stopped. */
  hit: Hit | undefined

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
    return (
      this.breakpoints.size > 0 ||
      this.temporary !== undefined ||
      this.inCore.length > 0 ||
      this.waiting
    )
  }

  setBreakpoints(addresses: Iterable<number>) {
    this.breakpoints = new Set(addresses)
    this.arm()
  }

  /** Whether it runs one instruction at a time, to see reads and writes. */
  get slow(): boolean {
    return !this.waiting && this.watches.some((w) => w.when !== 'change')
  }

  setWatches(watches: Array<Watch>) {
    this.watches = watches
    this.hold()
    this.arm()
    this.changePace()
  }

  /**
   * Starting up changes memory all over the place: leave watches off until the
   * program gets to an address, or until `startWatching`.
   */
  watchFrom(address?: number) {
    this.waiting = true
    this.waitsFor = address
    this.arm()
  }

  startWatching() {
    if (!this.waiting) return
    this.waiting = false
    this.waitsFor = undefined
    this.hold()
    this.arm()
    this.changePace()
  }

  /** Watches came or went while it's running: fast or slow from now on. */
  private changePace() {
    if (this.status === 'paused') return
    if (this.slow && !this.job) {
      this.halt()
      this.startCrawling()
    } else if (!this.slow && this.crawling && this.temporary === undefined) {
      this.job = undefined
      this.crawling = false
      this.core.debugger_play()
    }
  }

  set(register: Settable, value: number) {
    if (this.status === 'running') return
    const c = this.core
    if (register === 'pc') c.c64_setPC(value & 0xffff)
    if (register === 'a') c.c64_setRegA(value & 0xff)
    if (register === 'x') c.c64_setRegX(value & 0xff)
    if (register === 'y') c.c64_setRegY(value & 0xff)
    this.changed()
  }

  setFlag(flag: keyof Registers['flags'], on: boolean) {
    if (this.status === 'running') return
    this.core[`c64_setFlag${flag}`](on ? 1 : 0)
    this.changed()
  }

  /** Write as the CPU would: to chips where they are, and to RAM under ROM. */
  write(address: number, value: number) {
    if (this.status === 'running') return
    this.core.c64_cpuWrite(address & 0xffff, value & 0xff)
    this.hold()
    this.arm()
    this.changed()
  }

  pause() {
    if (this.status === 'paused') return
    this.crawling = false
    this.job = undefined
    this.temporary = undefined
    this.arm()
    this.halt()
    this.changed()
  }

  private halt() {
    if (!this.core.debugger_isRunning()) return
    this.core.debugger_pause()
    this.core.debugger_update(1)
  }

  resume() {
    if (this.status === 'running') return
    this.hold()
    this.arm()
    if (this.slow) this.startCrawling()
    else this.core.debugger_play()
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
    else if (this.status !== this.last) {
      if (this.waiting && this.pc === this.waitsFor) {
        this.startWatching()
        if (!this.breakpoints.has(this.pc)) {
          if (this.slow) this.startCrawling()
          else this.core.debugger_play()
          return
        }
      }
      // Only ROM or a chip coming into view: that isn't a change.
      if (!this.tripped() && this.falseAlarm) {
        this.core.debugger_play()
        return
      }
      this.changed()
    }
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
    this.hold()
    this.arm()
    this.hit = undefined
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
    if (this.last === 'running') this.hit = undefined
    this.onChange(this.last)
  }

  /** The core has no way to list or name breakpoints: replace the lot. */
  private arm() {
    this.core.breakpoints_pcClearAll()
    for (const a of this.breakpoints) this.core.breakpoints_pcAdd(a)
    if (this.temporary !== undefined && !this.breakpoints.has(this.temporary))
      this.core.breakpoints_pcAdd(this.temporary)
    if (this.waiting && this.waitsFor !== undefined)
      this.core.breakpoints_pcAdd(this.waitsFor)
    for (const m of this.inCore) this.core.breakpoint_memoryRemove(...m)
    this.inCore = this.waiting
      ? []
      : [...this.held].map(([a, { seen }]) => [a, DIFFERS, seen])
    for (const m of this.inCore) this.core.breakpoints_memoryAdd(...m)
  }

  /** Remember what's in memory that is watched for changes. */
  private hold() {
    this.held.clear()
    for (const { address, when } of this.watches)
      if (when === 'change')
        this.held.set(address, {
          seen: this.read(address),
          ram: this.core.c64_ramRead(address) & 0xff,
        })
  }

  private falseAlarm = false

  /** Whether something watched has changed since it was last looked at. */
  private tripped(): boolean {
    this.falseAlarm = false
    if (this.waiting || !this.held.size) return false
    const changed = [...this.held].filter(
      ([a, was]) => this.read(a) !== was.seen,
    )
    if (!changed.length) return false
    const real = changed.find(
      ([a, was]) =>
        (a >= 0xd000 && a < 0xe000) ||
        (this.core.c64_ramRead(a) & 0xff) !== was.ram,
    )
    if (real) {
      const [address, { seen }] = real
      const after = this.read(address)
      this.hit = { address, when: 'change', before: seen, after }
    }
    this.falseAlarm = !real
    this.hold()
    this.arm()
    return !!real
  }

  /** Whether the next instruction reads or writes something watched. */
  private touching(): boolean {
    if (!this.slow) return false
    const c = this.core
    let hit: Hit | undefined
    accesses(
      this.look,
      {
        pc: this.pc,
        x: c.c64_getRegX() & 0xff,
        y: c.c64_getRegY() & 0xff,
        sp: this.sp,
      },
      (address, how) => {
        hit ??= this.watches.find(
          (w) => w.address === address && w.when === how,
        )
      },
    )
    if (hit) this.hit = { address: hit.address, when: hit.when }
    return !!hit
  }

  private readonly look = (address: number) => this.read(address)

  private startCrawling() {
    this.crawling = true
    this.job = this.crawl()
  }

  /** Run one instruction after another until there is a reason to stop. */
  private *crawl(): Job {
    this.crawling = true
    let from = performance.now()
    let line = this.core.c64_getRasterY()
    /** Milliseconds the C64 may run before it's ahead of a real one. */
    let allowed = BUDGET
    for (let n = 1; ; n++) {
      this.core.debugger_step()
      const now = this.core.c64_getRasterY()
      allowed -= ((now - line + LINES) % LINES) * LINE
      line = now
      if (
        this.pc === this.temporary ||
        this.breakpoints.has(this.pc) ||
        this.tripped() ||
        this.touching()
      ) {
        this.crawling = false
        return true
      }
      if (allowed > 0 && (n % 16 || performance.now() - from < BUDGET)) continue
      yield
      const time = performance.now()
      allowed = Math.min(20, allowed + time - from)
      from = time
    }
  }

  crawling = false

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
      if (this.breakpoints.has(this.pc) || this.hit) return false
      if (this.tripped() || this.touching()) return false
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
        if (this.slow) yield* this.crawl()
        else {
          this.core.debugger_play()
          do yield
          while (this.core.debugger_isRunning())
        }
        if (this.pc === address && this.sp === sp) return true
        // A deeper call of the same code goes past the address too.
        if (this.breakpoints.has(this.pc) || this.hit || this.tripped())
          return false
      }
    } finally {
      this.temporary = undefined
      this.arm()
    }
  }
}
