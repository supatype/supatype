// Main-thread side: one warm isolate per function, with Supabase-style limits.
//   memory: resourceLimits.maxOldGenerationSizeMb makes V8 stop an allocation at the heap limit.
//           Deno 2.9.8 only ends the worker when that happens in top-level code; inside a handler
//           the stop is swallowed and the isolate goes deaf (see protocol.ts), so a deaf isolate is
//           killed here as over its memory. Heap and external (ArrayBuffer) memory reported in
//           answer to pings are held to the limit too.
//   CPU:    the isolate thread's CPU time as it reports it (process.threadCpuUsage), plus any span in
//           which it has answered nothing (a loop that never yields), accumulated over the
//           isolate's life. At the soft limit the isolate is retired (new requests go to a fresh
//           one, in-flight ones finish); at the hard limit it is terminated and its calls answer 546.
import { MessageChannel, Worker } from "node:worker_threads"
import type { MessagePort } from "node:worker_threads"
import { ALIVE_BEAT } from "./protocol.ts"
import type { FunctionContextLite, HostMessage, MainMessage, Usage } from "./protocol.ts"

export interface Limits {
  memoryMb: number
  cpuSoftMs: number
  cpuHardMs: number
  pollMs: number
}

export type LimitReason = "memory" | "cpu" | "crashed"

export class WorkerLimitError extends Error {
  constructor(readonly reason: LimitReason, detail: string) {
    super(detail)
  }
}

interface Pending {
  resolve(res: Response): void
  reject(err: Error): void
}

const HOST_URL = new URL("./isolate-host.ts", import.meta.url)
/** An isolate whose timer beats but whose port has not answered for this long is deaf. */
const DEAF_MS = 250
const MB = 1048576

export class FunctionIsolate {
  readonly worker: Worker
  readonly ready: Promise<void>
  readonly spawnedAt = performance.now()
  readyMs = 0
  retired = false
  killReason: LimitReason | undefined
  usage: Usage = { cpuMs: 0, heapUsed: 0, external: 0 }
  private cpuBaseMs = 0
  private lastAnswerAt = performance.now()
  private lastBeatAt = 0
  private nextId = 1
  private streaming = 0
  private readonly pending = new Map<number, Pending>()
  /** Ends each tracked body with an error; a body whose isolate is gone otherwise never ends. */
  private readonly cutBodies = new Set<(err: Error) => void>()
  private readonly port: MessagePort

  constructor(readonly fn: string, entrypoint: string, readonly limits: Limits, private readonly onGone: (iso: FunctionIsolate) => void) {
    const { port1, port2 } = new MessageChannel()
    this.port = port1
    this.worker = new Worker(HOST_URL, {
      workerData: { entrypoint, port: port2 },
      transferList: [port2],
      resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb },
    })
    this.ready = new Promise((resolve, reject) => {
      this.port.on("message", (m: HostMessage) => {
        this.lastAnswerAt = performance.now()
        if (m.type === "usage" && !this.readyMs) {
          this.cpuBaseMs = m.cpuMs
          this.readyMs = performance.now() - this.spawnedAt
          resolve()
        }
        this.onMessage(m)
      })
      this.worker.on("error", (e: Error) => {
        if (/memory limit/i.test(e.message)) this.killReason ??= "memory"
        reject(e)
      })
    })
    this.ready.catch(() => {})
    this.worker.on("message", (m: unknown) => m === ALIVE_BEAT && (this.lastBeatAt = performance.now()))
    this.worker.on("exit", () => this.onExit())
  }

  get inflight(): number {
    return this.pending.size + this.streaming
  }

  /** CPU since the function loaded: what the isolate last reported, plus the silence since then. */
  cpuMs(): number {
    if (!this.readyMs) return 0
    const silentMs = Math.max(0, performance.now() - this.lastAnswerAt - this.limits.pollMs)
    return this.usage.cpuMs - this.cpuBaseMs + silentMs
  }

  /** Beating from its timer but not answering on its port: a swallowed heap-limit stop. */
  deaf(): boolean {
    const now = performance.now()
    return this.readyMs > 0 && now - this.lastBeatAt < DEAF_MS && now - this.lastAnswerAt > DEAF_MS
  }

  ping(): void {
    this.post({ type: "ping" })
  }

  fetch(req: Request, ctx: FunctionContextLite): Promise<Response> {
    const id = this.nextId++
    const body = req.body
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.post({ type: "req", id, method: req.method, url: req.url, headers: [...req.headers], body, ctx }, body ? [body] : [])
    })
  }

  kill(reason: LimitReason): void {
    this.killReason ??= reason
    this.worker.terminate()
  }

  /** Stop taking new requests; terminate once the in-flight ones finish. */
  retire(): void {
    this.retired = true
    this.finishRetire()
  }

  private post(msg: MainMessage, transfer: ReadableStream<Uint8Array>[] = []): void {
    // deno-lint-ignore no-explicit-any
    this.port.postMessage(msg, transfer as any)
  }

  private onMessage(m: HostMessage): void {
    if (m.type === "usage") {
      this.usage = m
      return
    }
    const p = this.pending.get(m.id)
    if (!p) return
    this.pending.delete(m.id)
    if (m.type === "res") {
      const body = m.body && this.trackBody(m.body)
      p.resolve(new Response(body, { status: m.status, statusText: m.statusText, headers: m.headers }))
    } else p.reject(new Error(m.message))
    this.finishRetire()
  }

  /**
   * The response body, counted as in flight until it ends. The stream is read from the isolate, so
   * terminating a retired isolate as soon as its handler returned cut the body off, and a body cut
   * off that way never ends: the reader waits forever (the spike hung on exactly that).
   */
  private trackBody(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    this.streaming++
    const reader = body.getReader()
    let open = true
    let cut: ((err: Error) => void) | undefined
    const done = () => {
      if (!open) return
      open = false
      this.streaming--
      if (cut) this.cutBodies.delete(cut)
      this.finishRetire()
    }
    const cutBodies = this.cutBodies
    return new ReadableStream<Uint8Array>({
      start(controller) {
        cut = (err) => {
          controller.error(err)
          done()
        }
        cutBodies.add(cut)
      },
      async pull(controller) {
        try {
          const { value, done: end } = await reader.read()
          if (end) {
            controller.close()
            done()
          } else controller.enqueue(value)
        } catch (err) {
          controller.error(err)
          done()
        }
      },
      async cancel(reason) {
        done()
        await reader.cancel(reason)
      },
    })
  }

  private finishRetire(): void {
    if (this.retired && this.inflight === 0) this.worker.terminate()
  }

  private onExit(): void {
    const reason = this.killReason ?? (this.retired ? undefined : "crashed")
    const detail = `function ${this.fn} stopped: ${reason ?? "retired"}`
    for (const p of this.pending.values()) p.reject(new WorkerLimitError(reason ?? "crashed", detail))
    this.pending.clear()
    for (const cut of [...this.cutBodies]) cut(new WorkerLimitError(reason ?? "crashed", `${detail} mid-response`))
    this.port.close()
    this.onGone(this)
  }
}

export class IsolatePool {
  private readonly live = new Map<string, FunctionIsolate>()
  private readonly all = new Set<FunctionIsolate>()
  private readonly timer: ReturnType<typeof setInterval>
  readonly events: string[] = []

  constructor(private readonly entrypoints: Record<string, string>, readonly limits: Limits) {
    this.timer = setInterval(() => this.watch(), limits.pollMs)
  }

  async fetch(fn: string, req: Request, ctx: FunctionContextLite): Promise<Response> {
    const iso = this.isolateFor(fn)
    await iso.ready
    return iso.fetch(req, ctx)
  }

  isolateFor(fn: string): FunctionIsolate {
    const current = this.live.get(fn)
    if (current && !current.retired) return current
    const entry = this.entrypoints[fn]
    if (!entry) throw new Error(`no function ${fn}`)
    const iso = new FunctionIsolate(fn, entry, this.limits, (gone) => this.forget(gone))
    this.live.set(fn, iso)
    this.all.add(iso)
    return iso
  }

  stats(): Record<string, number | string | boolean>[] {
    return [...this.all].map((i) => ({
      fn: i.fn,
      cpuMs: Math.round(i.cpuMs()),
      heapMb: Math.round(i.usage.heapUsed / MB),
      externalMb: Math.round(i.usage.external / MB),
      retired: i.retired,
      inflight: i.inflight,
      readyMs: Math.round(i.readyMs),
    }))
  }

  close(): void {
    clearInterval(this.timer)
    for (const i of this.all) i.worker.terminate()
  }

  private forget(gone: FunctionIsolate): void {
    this.all.delete(gone)
    if (this.live.get(gone.fn) === gone) this.live.delete(gone.fn)
    const why = gone.killReason ?? (gone.retired ? "retired" : "crashed")
    this.events.push(`${gone.fn}: isolate exited (${why}) after ${gone.cpuMs().toFixed(0)} ms CPU`)
  }

  private watch(): void {
    for (const iso of this.all) {
      const breach = this.breach(iso)
      if (breach === "retire") {
        this.events.push(`${iso.fn}: soft CPU limit at ${iso.cpuMs().toFixed(0)} ms, retiring`)
        iso.retire()
      } else if (breach) {
        this.events.push(`${iso.fn}: ${breach.detail}, terminating`)
        iso.kill(breach.reason)
      }
      iso.ping()
    }
  }

  private breach(iso: FunctionIsolate): "retire" | { reason: LimitReason; detail: string } | undefined {
    const limitBytes = this.limits.memoryMb * MB
    if (iso.deaf()) return { reason: "memory", detail: "deaf after a swallowed heap-limit stop" }
    if (iso.usage.heapUsed > limitBytes) return { reason: "memory", detail: `heap ${(iso.usage.heapUsed / MB).toFixed(0)} MB` }
    if (iso.usage.external > limitBytes) return { reason: "memory", detail: `external ${(iso.usage.external / MB).toFixed(0)} MB` }
    const cpu = iso.cpuMs()
    if (cpu >= this.limits.cpuHardMs) return { reason: "cpu", detail: `hard CPU limit at ${cpu.toFixed(0)} ms` }
    if (cpu >= this.limits.cpuSoftMs && !iso.retired) return "retire"
    return undefined
  }
}
