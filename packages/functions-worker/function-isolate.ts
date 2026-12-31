/**
 * Main-thread side of one function's isolate: spawns the Worker, sends it calls, and ends the calls
 * and bodies it still owes when the isolate stops. What decides to stop it is isolate-pool.ts.
 */
import { MessageChannel, Worker } from "node:worker_threads"
import type { MessagePort } from "node:worker_threads"
import type { FunctionContext } from "./invocation.ts"
import type { LogLine } from "./logging.ts"
import { MAX_SHARERS, SharedCpu } from "./shared-cpu.ts"
import type { Copy } from "./copies.ts"
import { EMPTY_SOURCE_SNAPSHOT } from "./source-snapshot.ts"
import type { FunctionSourceSnapshot } from "./source-snapshot.ts"
import type { Holder } from "./worker-memory.ts"
import { beatOf, headerPairs, POLL_MS, sharedNow, streamTransfer } from "./isolate-protocol.ts"
import type { Beat, HostMessage, MainMessage, Usage } from "./isolate-protocol.ts"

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
  stackOrigin: string | null
  /** What the function's own `process.env` starts with. */
  env: Record<string, string>
  /** The sources captured at worker start, so every copy loads the same code. */
  sources?: FunctionSourceSnapshot
  onLog(line: LogLine): void
  onGone(isolate: FunctionIsolate): void
}

interface Pending {
  resolve(res: Response): void
  reject(err: Error): void
  /** Counts the call out of the isolate's shared CPU. */
  endCpu(): void
  /** Set once its caller has gone. */
  dropTimer?: ReturnType<typeof setTimeout>
}

/** How long a time each count of the CPU share covers: long enough that one short piece of work is not a busy copy. */
const SHARE_MS = 200
/** A copy that was busy this recently still counts as needing its core: between two calls it has none. */
const RECENT_MS = 1000

/** How long a call whose caller has gone, or was told it took too long, may still take to settle. */
const DROP_MS = 5000
/** The answer such a call gets, which nobody reads: nginx's status for a client that closed the request. */
const CALLER_GONE_STATUS = 499
const MB = 1048576

const HOST_URL = new URL("./isolate-host.ts", import.meta.url)

export class FunctionIsolate implements Copy, Holder {
  readonly ready: Promise<void>
  /** When it last had a call. */
  usedAt = performance.now()
  /** When it was last seen busy (copies.ts). */
  busyAt = -Infinity
  /** When it last went from no call to one. */
  private inCallSince = 0
  /** When it was retired. */
  retiredAt: number | undefined
  killReason: StopReason | undefined
  /** Told to stop because its function has another copy. */
  isShed = false
  usage: Usage = { cpuMs: 0, heapUsed: 0, heapTotal: 0, external: 0, at: 0 }
  /** When the isolate last answered a ping. Its other messages do not count: a loop that logs answers none. */
  lastAnswerAt = performance.now()
  /** The beats made while a ping waited and the private port delivered nothing: how many, and over how long. */
  stuckBeats = 0
  stuckForMs = 0
  readonly sharedCpu = new SharedCpu()
  /** CPU the isolate had used when it finished loading: loading is not counted against the function. */
  cpuBaseMs = 0
  isReady = false
  private exited = false
  private crashDetail = ""
  private nextId = 1
  /** When each ping it has not answered was sent, the oldest first. */
  private pings: number[] = []
  /** CPU it may have used since its last answer, from the process's own count (silent-cpu.ts). */
  private silentCpuMs = 0
  /** The CPU it had reported when it was last asked. */
  private takenCpuMs = 0
  /** The time counted towards the next CPU share, how much of it went on computing, and the last share. */
  private countedMs = 0
  private computedMs = 0
  private share = 0
  /** Since when a ping has waited with nothing answered. */
  private waitingSince = 0
  private delivered = 0
  private stuckSince = 0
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
      workerData: {
        entrypoint,
        port: port2,
        forwardingSecret: options.forwardingSecret,
        stackOrigin: options.stackOrigin,
        sources: options.sources ?? EMPTY_SOURCE_SNAPSHOT,
      },
      transferList: [port2],
      env: options.env,
      ...(options.memoryMb !== undefined && { resourceLimits: { maxOldGenerationSizeMb: options.memoryMb } }),
    })
    this.ready = new Promise((resolve, reject) => (this.settleReady = { resolve, reject }))
    this.ready.catch(() => undefined)
    this.port.on("message", (m: HostMessage) => this.onMessage(m))
    this.worker.on("message", (m: unknown) => this.onBeat(beatOf(m)))
    this.worker.on("error", (e: Error) => this.onError(e))
    this.worker.on("exit", () => this.onExit())
  }

  get retired(): boolean {
    return this.retiredAt !== undefined
  }

  get heldMb(): number {
    return (this.usage.heapTotal + this.usage.external) / MB
  }

  get inflight(): number {
    return this.pending.size + this.streaming + this.waiting
  }

  /** How long it has answered nothing past the wait for the next ping, as of `now`. */
  silentMs(now: number): number {
    return Math.max(0, now - this.lastAnswerAt - POLL_MS)
  }

  /**
   * Whether others should leave it a core though it is not busy at this moment: it was a moment ago, or
   * it has had calls for too short a time to say whether they compute.
   */
  neededCore(now: number): boolean {
    return now - this.busyAt < RECENT_MS || (this.inflight > 0 && now - this.inCallSince < 2 * SHARE_MS)
  }

  /** The CPU it reported since the last time this was asked. */
  takeReportedCpu(): number {
    const ms = this.usage.cpuMs - this.takenCpuMs
    this.takenCpuMs = this.usage.cpuMs
    return ms
  }

  /** The process used this much CPU that may have been this isolate's, as it answered nothing. */
  addSilentCpu(ms: number): void {
    this.silentCpuMs += ms
  }

  /**
   * The CPU its silence is charged as: what it can have used, for it may only have waited for a core. A
   * part is charged whatever the process used, so code that blocks without computing is stopped too.
   * Loading is charged whole.
   */
  silentCharge(now: number): number {
    const silent = this.silentMs(now)
    return this.isReady ? Math.max(silent / MAX_SHARERS, Math.min(silent, this.silentCpuMs)) : silent
  }

  /** The share of the last moments it spent computing, from 0 to 1. Answering nothing counts as computing. */
  cpuShare(now: number): number {
    return this.silentMs(now) > SHARE_MS ? 1 : this.share
  }

  /**
   * Sends the call once the function has loaded. A call waiting for that counts as in flight, so an
   * isolate is never retired and terminated under it.
   */
  async call(req: Request, ctx: FunctionContext): Promise<Response> {
    this.usedAt = performance.now()
    if (this.inflight === 0) this.inCallSince = this.usedAt
    this.waiting++
    try {
      await this.ready
    } finally {
      this.waiting--
    }
    return this.fetch(req, ctx)
  }

  ping(): void {
    const now = sharedNow()
    if (this.pings.length === 0) this.waitingSince = now
    this.pings.push(now)
    this.post({ type: "ping" })
  }

  /** Sends the call; the answer is the Response the function returned, its body still streaming. */
  fetch(req: Request, ctx: FunctionContext): Promise<Response> {
    const id = this.nextId++
    const body = req.body
    return new Promise((resolve, reject) => {
      if (this.exited) return reject(this.stopError())
      this.pending.set(id, { resolve, reject, endCpu: this.sharedCpu.begin() })
      this.post({ type: "call", id, method: req.method, url: req.url, headers: headerPairs(req.headers), body, ctx }, body ? [body] : [])
      if (req.signal.aborted) this.abandon(id)
      else req.signal.addEventListener("abort", () => this.abandon(id), { once: true })
    })
  }

  /** Stops it at once. Without a reason its calls have all been answered for it. */
  kill(reason?: StopReason): void {
    this.killReason ??= reason
    void this.worker.terminate()
  }

  /** Stop taking new calls; terminate once the ones in flight, and their bodies, have finished. */
  retire(): void {
    this.retiredAt ??= performance.now()
    this.finishRetire()
  }

  /** The caller has gone. The function is told, and gets a moment to end the call itself. */
  private abandon(id: number): void {
    this.post({ type: "abort", id })
    const call = this.pending.get(id)
    if (call) call.dropTimer = setTimeout(() => this.drop(id), DROP_MS)
  }

  /** A call that never settles would keep a retired isolate, and its memory, for ever. */
  private drop(id: number): void {
    const call = this.take(id)
    if (!call) return
    call.endCpu()
    call.resolve(new Response(null, { status: CALLER_GONE_STATUS }))
    this.finishRetire()
  }

  /** The pending call `id`, no longer pending. */
  private take(id: number): Pending | undefined {
    const call = this.pending.get(id)
    this.pending.delete(id)
    clearTimeout(call?.dropTimer)
    return call
  }

  private post(msg: MainMessage, transfer: ReadableStream<Uint8Array>[] = []): void {
    this.port.postMessage(msg, streamTransfer(transfer))
  }

  private onBeat(beat: Beat | undefined): void {
    if (beat === undefined) return
    if (this.pings.length === 0 || beat.at < this.waitingSince || beat.delivered !== this.delivered) {
      this.delivered = beat.delivered
      this.stuckBeats = 0
      this.stuckSince = beat.at
    } else this.stuckBeats++
    this.stuckForMs = beat.at - this.stuckSince
  }

  private onMessage(m: HostMessage): void {
    if (m.type === "log") return this.options.onLog(m.line)
    if (m.type === "usage") return this.onUsage(m)
    if (m.type === "load-failed") return this.onLoadFailed(m.message)
    const call = this.take(m.id)
    if (!call) return discard(m)
    // A call with a body goes on using CPU until the body ends.
    if (m.type !== "answer" || m.body === null) call.endCpu()
    if (m.type === "answer") {
      const body = m.body && this.trackBody(m.body, call.endCpu)
      call.resolve(new Response(body, { status: m.status, statusText: m.statusText, headers: m.headers }))
    } else call.reject(new Error(m.message))
    this.finishRetire()
  }

  private onUsage(m: Usage): void {
    this.lastAnswerAt = performance.now()
    this.silentCpuMs = 0
    if (this.isReady) this.countShare(m, m.at - (this.pings.shift() ?? m.at))
    this.usage = m
    this.sharedCpu.report(m.cpuMs)
    if (this.isReady) {
      this.waitingSince = sharedNow()
      return
    }
    this.isReady = true
    this.cpuBaseMs = m.cpuMs
    this.settleReady?.resolve()
  }

  /**
   * Adds the time since the last answer to the count; called before `usage` moves on to `m`. The ping
   * took `answerMs` to be answered, by the isolate's clock, so a main thread that was held up and sent
   * none does not make it look busy.
   */
  private countShare(m: Usage, answerMs: number): void {
    const sinceMs = m.at - this.usage.at
    this.countedMs += sinceMs
    this.computedMs += Math.max(m.cpuMs - this.usage.cpuMs, Math.min(sinceMs, answerMs))
    if (this.countedMs < SHARE_MS) return
    this.share = this.computedMs / this.countedMs
    this.countedMs = this.computedMs = 0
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
  private trackBody(body: ReadableStream<Uint8Array>, endCpu: () => void): ReadableStream<Uint8Array> {
    this.streaming++
    const reader = body.getReader()
    let cut: ((err: Error) => void) | undefined
    let open = true
    const done = (): void => {
      if (!open) return
      open = false
      this.streaming--
      endCpu()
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
    for (const id of [...this.pending.keys()]) this.take(id)?.reject(err)
    for (const cut of [...this.cutBodies]) cut(err)
    this.port.close()
    this.options.onGone(this)
  }
}

/** An answer nobody waits for any more: its body would otherwise stay open in the isolate. */
function discard(m: HostMessage): void {
  if (m.type === "answer") void m.body?.cancel().catch(() => undefined)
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
