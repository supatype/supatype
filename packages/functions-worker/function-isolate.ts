/**
 * Main-thread side of one function's isolate: spawns the Worker, sends it calls, and ends the calls
 * and bodies it still owes when the isolate stops. What decides to stop it is isolate-pool.ts.
 */
import { MessageChannel, Worker } from "node:worker_threads"
import type { MessagePort } from "node:worker_threads"
import type { FunctionContext } from "./invocation.ts"
import type { LogLine } from "./logging.ts"
import { ALIVE_BEAT, headerPairs, streamTransfer } from "./isolate-protocol.ts"
import type { HostMessage, MainMessage, Usage } from "./isolate-protocol.ts"

/** Why the worker stopped an isolate. */
export type StopReason = "memory" | "cpu"

/** The isolate was stopped for passing a limit; the call answers 546. */
export class WorkerLimitError extends Error {
  constructor(readonly reason: StopReason, detail: string) {
    super(detail)
  }
}

/** The isolate exited without being stopped for a limit (an uncaught error in it, say). */
export class IsolateCrashedError extends Error {}

/** The function's module would not load, or exports no handler. */
export class LoadFailedError extends Error {}

export interface IsolateOptions {
  /** Heap limit in megabytes, passed to V8; undefined for none. */
  memoryMb: number | undefined
  forwardingSecret: string
  onLog(line: LogLine): void
  onGone(isolate: FunctionIsolate): void
}

interface Pending {
  resolve(res: Response): void
  reject(err: Error): void
}

const HOST_URL = new URL("./isolate-host.ts", import.meta.url)

export class FunctionIsolate {
  readonly ready: Promise<void>
  readonly spawnedAt = performance.now()
  retired = false
  killReason: StopReason | undefined
  usage: Usage = { cpuMs: 0, heapUsed: 0, external: 0 }
  /** When the isolate last answered on its private port, and last beat on the timer channel. */
  lastAnswerAt = performance.now()
  lastBeatAt = 0
  /** CPU the isolate had used when it finished loading: loading is not counted against the function. */
  cpuBaseMs = 0
  isReady = false
  private exited = false
  private crashDetail = ""
  private nextId = 1
  private streaming = 0
  private waiting = 0
  private settleReady: { resolve(): void; reject(err: Error): void } | undefined
  private readonly worker: Worker
  private readonly port: MessagePort
  private readonly pending = new Map<number, Pending>()
  /** Ends each tracked body with an error; a body whose isolate is gone otherwise never ends. */
  private readonly cutBodies = new Set<(err: Error) => void>()

  constructor(readonly fn: string, entrypoint: string, private readonly options: IsolateOptions) {
    const { port1, port2 } = new MessageChannel()
    this.port = port1
    this.worker = new Worker(HOST_URL, {
      workerData: { entrypoint, port: port2, forwardingSecret: options.forwardingSecret },
      transferList: [port2],
      ...(options.memoryMb !== undefined && { resourceLimits: { maxOldGenerationSizeMb: options.memoryMb } }),
    })
    this.ready = new Promise((resolve, reject) => (this.settleReady = { resolve, reject }))
    this.ready.catch(() => undefined)
    this.port.on("message", (m: HostMessage) => this.onMessage(m))
    this.worker.on("message", (m: unknown) => m === ALIVE_BEAT && (this.lastBeatAt = performance.now()))
    this.worker.on("error", (e: Error) => this.onError(e))
    this.worker.on("exit", () => this.onExit())
  }

  get inflight(): number {
    return this.pending.size + this.streaming + this.waiting
  }

  /**
   * Sends the call once the function has loaded. A call waiting for that counts as in flight, so an
   * isolate is never retired and terminated under it.
   */
  async call(req: Request, ctx: FunctionContext): Promise<Response> {
    this.waiting++
    try {
      await this.ready
    } finally {
      this.waiting--
    }
    return this.fetch(req, ctx)
  }

  ping(): void {
    this.post({ type: "ping" })
  }

  /** Sends the call; the answer is the Response the function returned, its body still streaming. */
  fetch(req: Request, ctx: FunctionContext): Promise<Response> {
    const id = this.nextId++
    const body = req.body
    return new Promise((resolve, reject) => {
      if (this.exited) return reject(this.stopError())
      this.pending.set(id, { resolve, reject })
      this.post({ type: "call", id, method: req.method, url: req.url, headers: headerPairs(req.headers), body, ctx }, body ? [body] : [])
      req.signal.addEventListener("abort", () => this.post({ type: "abort", id }), { once: true })
    })
  }

  kill(reason: StopReason): void {
    this.killReason ??= reason
    void this.worker.terminate()
  }

  /** Stop taking new calls; terminate once the ones in flight, and their bodies, have finished. */
  retire(): void {
    this.retired = true
    this.finishRetire()
  }

  private post(msg: MainMessage, transfer: ReadableStream<Uint8Array>[] = []): void {
    this.port.postMessage(msg, streamTransfer(transfer))
  }

  private onMessage(m: HostMessage): void {
    this.lastAnswerAt = performance.now()
    if (m.type === "log") return this.options.onLog(m.line)
    if (m.type === "usage") return this.onUsage(m)
    if (m.type === "load-failed") return this.onLoadFailed(m.message)
    const call = this.pending.get(m.id)
    if (!call) return
    this.pending.delete(m.id)
    if (m.type === "answer") {
      const body = m.body && this.trackBody(m.body)
      call.resolve(new Response(body, { status: m.status, statusText: m.statusText, headers: m.headers }))
    } else call.reject(new Error(m.message))
    this.finishRetire()
  }

  private onUsage(m: Usage): void {
    this.usage = m
    if (this.isReady) return
    this.isReady = true
    this.cpuBaseMs = m.cpuMs
    this.settleReady?.resolve()
  }

  private onLoadFailed(message: string): void {
    this.settleReady?.reject(new LoadFailedError(message))
    void this.worker.terminate()
  }

  private onError(e: Error): void {
    this.crashDetail = e.message
    if (/memory limit/i.test(e.message)) this.killReason ??= "memory"
  }

  /**
   * The response body, counted as in flight until it ends. It is read from the isolate, so
   * terminating a retired isolate as soon as its handler returned would cut it off, and a body cut
   * off that way never ends: its reader waits for ever.
   */
  private trackBody(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    this.streaming++
    const reader = body.getReader()
    let cut: ((err: Error) => void) | undefined
    let open = true
    const done = (): void => {
      if (!open) return
      open = false
      this.streaming--
      if (cut) this.cutBodies.delete(cut)
      this.finishRetire()
    }
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        cut = (err) => {
          controller.error(err)
          done()
        }
        this.cutBodies.add(cut)
      },
      pull: (controller) => pullChunk(reader, controller, done),
      cancel: async (reason) => {
        done()
        await reader.cancel(reason)
      },
    })
  }

  private finishRetire(): void {
    if (this.retired && this.inflight === 0) void this.worker.terminate()
  }

  private stopError(): Error {
    const reason = this.killReason
    if (reason !== undefined) return new WorkerLimitError(reason, `function ${this.fn} was stopped: ${reason} limit`)
    return new IsolateCrashedError(`function ${this.fn} stopped unexpectedly${this.crashDetail ? `: ${this.crashDetail}` : ""}`)
  }

  private onExit(): void {
    this.exited = true
    const err = this.stopError()
    this.settleReady?.reject(err)
    for (const call of this.pending.values()) call.reject(err)
    this.pending.clear()
    for (const cut of [...this.cutBodies]) cut(err)
    this.port.close()
    this.options.onGone(this)
  }
}

/** One chunk from the isolate's body into ours; the body's end or error ends ours, and `done` counts it out. */
async function pullChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  controller: ReadableStreamDefaultController<Uint8Array>,
  done: () => void,
): Promise<void> {
  try {
    const chunk = await reader.read()
    if (chunk.done) {
      controller.close()
      done()
    } else controller.enqueue(chunk.value)
  } catch (err) {
    controller.error(err)
    done()
  }
}
