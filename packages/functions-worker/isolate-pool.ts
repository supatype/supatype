/**
 * One warm isolate per function, and the supervisor that holds each to its limits.
 *
 *   memory: V8 stops an allocation at `resourceLimits.maxOldGenerationSizeMb`. Deno 2.9.8 ends the
 *           isolate only when that happens in top-level code; inside a handler the stop is
 *           swallowed and the isolate goes deaf (isolate-protocol.ts), so a deaf isolate is stopped
 *           here as over its memory. Heap and external (ArrayBuffer) memory, which V8 does not
 *           limit, are held to the limit from what the isolate reports.
 *   CPU:    the isolate thread's CPU as it reports it (process.threadCpuUsage), plus any span in
 *           which it answered nothing (a loop that never yields), accumulated over the isolate's
 *           life. At the soft limit the isolate is retired (new calls go to a fresh one, in-flight
 *           ones finish); at the hard limit it is terminated and its calls answer 546. Silence is
 *           counted as CPU, so a busy machine can over-count: accepted (Cloud-Limit-Enforcement-Plan).
 */
import type { FunctionContext } from "./invocation.ts"
import type { LogLine } from "./logging.ts"
import { FunctionIsolate } from "./function-isolate.ts"
import type { StopReason } from "./function-isolate.ts"
import type { IsolateLimits } from "./isolate-limits.ts"
import { POLL_MS } from "./isolate-protocol.ts"

const MB = 1048576
/** An isolate that beats on, this long after its last answer on its port, is deaf. */
const DEAF_MS = 250

export interface PoolOptions {
  limits: IsolateLimits
  forwardingSecret: string
  onLog(line: LogLine): void
  /** The pool's own events: a retire, a stop. */
  onEvent(level: LogLine["level"], message: string, fn: string): void
}

type Breach = "retire" | { reason: StopReason; detail: string }

export class IsolatePool {
  private readonly live = new Map<string, FunctionIsolate>()
  private readonly all = new Set<FunctionIsolate>()
  private readonly timer: ReturnType<typeof setInterval>

  constructor(private readonly entrypoints: Record<string, string>, private readonly options: PoolOptions) {
    this.timer = setInterval(() => this.watch(), POLL_MS)
  }

  async fetch(fn: string, req: Request, ctx: FunctionContext): Promise<Response> {
    return this.isolateFor(fn).call(req, ctx)
  }

  close(): void {
    clearInterval(this.timer)
    for (const isolate of this.all) isolate.kill("memory")
  }

  private isolateFor(fn: string): FunctionIsolate {
    const current = this.live.get(fn)
    if (current !== undefined && !current.retired) return current
    const entrypoint = this.entrypoints[fn]
    if (entrypoint === undefined) throw new Error(`no function ${fn}`)
    const isolate = new FunctionIsolate(fn, entrypoint, {
      memoryMb: this.options.limits.memoryMb,
      forwardingSecret: this.options.forwardingSecret,
      onLog: this.options.onLog,
      onGone: (gone) => this.forget(gone),
    })
    this.live.set(fn, isolate)
    this.all.add(isolate)
    return isolate
  }

  private forget(gone: FunctionIsolate): void {
    this.all.delete(gone)
    if (this.live.get(gone.fn) === gone) this.live.delete(gone.fn)
  }

  private watch(): void {
    for (const isolate of this.all) {
      const breach = this.breach(isolate)
      if (breach === "retire") this.retire(isolate)
      else if (breach !== undefined) this.stop(isolate, breach.reason, breach.detail)
      isolate.ping()
    }
  }

  private retire(isolate: FunctionIsolate): void {
    this.options.onEvent("info", `${isolate.fn}: soft CPU limit at ${cpuMs(isolate).toFixed(0)} ms, isolate retired`, isolate.fn)
    isolate.retire()
  }

  private stop(isolate: FunctionIsolate, reason: StopReason, detail: string): void {
    this.options.onEvent("error", `worker_limit: ${isolate.fn} stopped for ${reason}: ${detail}`, isolate.fn)
    isolate.kill(reason)
  }

  private breach(isolate: FunctionIsolate): Breach | undefined {
    return this.memoryBreach(isolate) ?? this.cpuBreach(isolate)
  }

  private memoryBreach(isolate: FunctionIsolate): Breach | undefined {
    const { memoryMb } = this.options.limits
    if (memoryMb === undefined) return undefined
    const limit = memoryMb * MB
    if (isDeaf(isolate)) return { reason: "memory", detail: "the heap limit was hit and Deno swallowed the stop" }
    if (isolate.usage.heapUsed > limit) return { reason: "memory", detail: `heap ${(isolate.usage.heapUsed / MB).toFixed(0)} MB` }
    if (isolate.usage.external > limit) return { reason: "memory", detail: `ArrayBuffers ${(isolate.usage.external / MB).toFixed(0)} MB` }
    return undefined
  }

  private cpuBreach(isolate: FunctionIsolate): Breach | undefined {
    const { cpuSoftMs, cpuHardMs } = this.options.limits
    const cpu = cpuMs(isolate)
    if (cpuHardMs !== undefined && cpu >= cpuHardMs) return { reason: "cpu", detail: `${cpu.toFixed(0)} ms of CPU` }
    // Loading is not the function's CPU: before it has loaded only the hard limit applies, which is
    // what stops a module that loops at the top level.
    if (cpuSoftMs !== undefined && cpu >= cpuSoftMs && isolate.isReady && !isolate.retired) return "retire"
    return undefined
  }
}

/** CPU since the function loaded: what the isolate last reported, plus the silence since then. */
function cpuMs(isolate: FunctionIsolate): number {
  const silentMs = Math.max(0, performance.now() - isolate.lastAnswerAt - POLL_MS)
  return isolate.usage.cpuMs - isolate.cpuBaseMs + silentMs
}

/**
 * Still beating from its timer long after it last answered on its port: a swallowed heap-limit
 * stop. An isolate blocked by a loop stops beating and answering together, so the gap between its
 * last beat and its last answer, not the time since either, is what tells the two apart.
 */
function isDeaf(isolate: FunctionIsolate): boolean {
  const now = performance.now()
  return isolate.isReady && now - isolate.lastBeatAt < DEAF_MS && isolate.lastBeatAt - isolate.lastAnswerAt > DEAF_MS
}
