import type { BuildRequest, BuildResult } from './build'
import type { WorkerReply } from './worker'

/** Longer than any sane build: a stuck worker is replaced. */
const TIMEOUT = 20_000

interface Job {
  request: BuildRequest
  done: Array<{
    resolve: (r: BuildResult) => void
    reject: (e: Error) => void
  }>
}

/**
 * Assembles in a worker, one build at a time. Asking again while one runs
 * queues the newest request only; everyone waiting gets that result.
 */
export class Builder {
  private worker: Worker | undefined
  private running: Job | undefined
  private waiting: Job | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private nextId = 1

  build(request: BuildRequest): Promise<BuildResult> {
    return new Promise((resolve, reject) => {
      const done = [...(this.waiting?.done ?? []), { resolve, reject }]
      this.waiting = { request, done }
      this.start()
    })
  }

  dispose() {
    clearTimeout(this.timer)
    this.worker?.terminate()
    this.worker = undefined
  }

  private start() {
    if (this.running || !this.waiting) return
    const job = this.waiting
    this.running = job
    this.waiting = undefined
    const id = this.nextId++
    const worker = (this.worker ??= new Worker(
      new URL('./worker.ts', import.meta.url),
      { type: 'module' },
    ))
    const finish = (settle: (d: Job['done'][number]) => void) => {
      clearTimeout(this.timer)
      this.running = undefined
      job.done.forEach(settle)
      this.start()
    }
    const fail = (message: string) => {
      worker.terminate()
      this.worker = undefined
      finish((d) => d.reject(new Error(message)))
    }
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      if (e.data.id !== id) return
      const { result, error } = e.data
      if (result) finish((d) => d.resolve(result))
      else fail(error ?? 'The assembler stopped')
    }
    worker.onerror = (e) => fail(e.message || 'The assembler stopped')
    this.timer = setTimeout(
      () => fail('This took too long to assemble, so it was stopped'),
      TIMEOUT,
    )
    worker.postMessage({ id, request: job.request })
  }
}
