/**
 * The warm isolates of each function, its copies, and the supervisor that holds each to its limits.
 *
 *   copies: a function starts with one. Another starts when a call finds every one busy (copies.ts),
 *           while the worker's busy copies, whatever their function, are fewer than the container's
 *           cores, and while every isolate could grow to its limit and still fit (worker-memory.ts). No
 *           call waits for it to load while another copy has loaded. An extra copy stops after a minute
 *           with no calls, or sooner when the isolates may outgrow the container or more copies are busy
 *           than there are cores. Without the container's size (worker-size.ts) a function keeps to one.
 *   memory: V8 stops an allocation at `resourceLimits.maxOldGenerationSizeMb`. Deno 2.9.8 ends the
 *           isolate only when that happens in top-level code; inside a handler the stop is
 *           swallowed and the isolate goes deaf (isolate-protocol.ts), so a deaf isolate is stopped
 *           here as over its memory. Heap and external (ArrayBuffer) memory, which V8 does not
 *           limit, are held to the limit from what the isolate reports. Isolates within their limits
 *           can still fill the container together, and its kill ends every function, so just before
 *           that the largest isolate is stopped.
 *   CPU:    the isolate thread's CPU as it reports it (process.threadCpuUsage), plus any span in
 *           which it answered nothing (a loop that never yields), accumulated over the isolate's
 *           life. At the soft limit the isolate is retired (new calls go to a fresh one, in-flight
 *           ones finish). The hard limit is one call's: the isolate is terminated, and its calls
 *           answer 546, once one of them must have used that much itself (shared-cpu.ts). Silence is
 *           counted as CPU as far as the process used CPU that no isolate reported (silent-cpu.ts), and
 *           not for the time the supervisor itself was held up, when it could hear no answer.
 *           Loading is all silence, slow on a busy machine, and gets the limit MAX_SHARERS times over.
 */
import type { FunctionContext } from "./invocation.ts"
import type { LogLine } from "./logging.ts"
import { FunctionIsolate } from "./function-isolate.ts"
import type { StopReason } from "./function-isolate.ts"
import type { IsolateLimits } from "./isolate-limits.ts"
import { allBusy, chooseCopy, isBusy } from "./copies.ts"
import { POLL_MS } from "./isolate-protocol.ts"
import { MAX_SHARERS } from "./shared-cpu.ts"
import { SilentCpu } from "./silent-cpu.ts"
import { WorkerMemory } from "./worker-memory.ts"
import type { WorkerSize } from "./worker-size.ts"

const MB = 1048576
/** An isolate that goes on beating for this long, at least this many times, while its private port delivers nothing is deaf. */
const DEAF_MS = 250
const DEAF_BEATS = 4
/** How long an extra copy is kept with no calls, and how long a function goes without another after one would not load or had to make room. */
const IDLE_MS = 60_000
/** How often copies nobody needs are looked for, and how many times in a row more must be busy than there are cores. */
const TIDY_MS = 1000
const CROWDED_LOOKS = 3
/** How long after stopping an isolate to save the container its memory is given to come back. */
const RELIEF_MS = 250
/** After this many stops that did not end the danger the memory is not the isolates', and stopping more would only end every call. */
const MAX_GUARD_STOPS = 10
/** How often the memory is looked at while the container is filling. */
const GUARD_MS = 10
/** The longest a call may take when no limit is set, and how long past that a retired isolate may stay. */
const DEFAULT_CALL_MS = 400_000
const RETIRED_SLACK_MS = 10_000

export interface PoolOptions {
  limits: IsolateLimits
  forwardingSecret: string
  /** The container's size; undefined keeps each function to one copy. */
  size?: WorkerSize
  idleMs?: number
  /** The memory the worker holds, in megabytes: what the process says unless a test says otherwise. */
  usedMb?: () => number
  /** CPU the process has used, in milliseconds: likewise. */
  processCpuMs?: () => number
  /** The longest a call may take; its caller has an answer by then. */
  callMs?: number
  stackOrigin: string | null
  /** What each function's own `process.env` starts with, whichever ran before it. */
  env: Record<string, string>
  onLog(line: LogLine): void
  /** The pool's own events: a copy started, retired or stopped. */
  onEvent(level: LogLine["level"], message: string, fn: string): void
}

type Breach = "retire" | { reason: StopReason; detail: string }

export class IsolatePool {
  private readonly all = new Set<FunctionIsolate>()
  private readonly timer: ReturnType<typeof setInterval>
  private readonly memory: WorkerMemory | undefined
  private readonly idleMs: number
  /** Until when a function gets no other copy, because its last would not load or had to make room. */
  private readonly noExtraUntil = new Map<string, number>()
  private watchedAt = performance.now()
  private tidiedAt = performance.now()
  /** Looks in a row that found more busy copies than cores. */
  private crowdedLooks = 0
  /** Until when the last stop to save the container is given to work. */
  private reliefUntil = 0
  private grownAtStopMb = 0
  /** Isolates stopped to save the container since it was last out of danger. */
  private guardStops = 0
  private guardTimer: ReturnType<typeof setTimeout> | undefined
  private readonly silentCpu: SilentCpu
  private readonly retiredMs: number

  constructor(private readonly entrypoints: Record<string, string>, private readonly options: PoolOptions) {
    const { size, limits, usedMb, idleMs = IDLE_MS } = options
    this.memory = size && new WorkerMemory(size.memoryMb, limits.memoryMb, usedMb)
    this.idleMs = idleMs
    this.silentCpu = new SilentCpu(options.processCpuMs)
    this.retiredMs = (options.callMs ?? DEFAULT_CALL_MS) + RETIRED_SLACK_MS
    this.timer = setInterval(() => this.watch(), POLL_MS)
  }

  async fetch(fn: string, req: Request, ctx: FunctionContext): Promise<Response> {
    return this.copyFor(fn).call(req, ctx)
  }

  close(): void {
    clearInterval(this.timer)
    clearTimeout(this.guardTimer)
    for (const isolate of this.all) isolate.kill("memory")
  }

  /** The function's copies that take calls, the oldest first. */
  private copiesOf(fn: string): FunctionIsolate[] {
    return [...this.all].filter((isolate) => isolate.fn === fn && !isolate.retired)
  }

  private copyFor(fn: string): FunctionIsolate {
    const copies = this.copiesOf(fn)
    if (this.wantsAnother(fn, copies)) {
      this.options.onEvent("info", `${fn}: busy, another copy started beside ${copies.length}`, fn)
      copies.push(this.start(fn))
    }
    return chooseCopy(copies, this.watchedAt) ?? this.startFirst(fn)
  }

  /** A function always gets one copy. When there is no room for it, the extra copies of the others stop. */
  private startFirst(fn: string): FunctionIsolate {
    if (!this.hasRoom()) for (const extra of this.extras()) this.stopForMemory(extra, "to make room for another function")
    return this.start(fn)
  }

  /** Judged as of the last watch, which leaves out the time the supervisor itself was held up. */
  private wantsAnother(fn: string, copies: FunctionIsolate[]): boolean {
    if (!allBusy(copies, this.watchedAt) || this.coresNeeded() >= this.cores) return false
    return performance.now() >= (this.noExtraUntil.get(fn) ?? 0) && this.hasRoom()
  }

  private get cores(): number {
    return this.options.size?.cores ?? 1
  }

  /** How many isolates need a core, of every function, retired ones included. */
  private coresNeeded(): number {
    return [...this.all].filter((isolate) => isBusy(isolate, this.watchedAt) || isolate.neededCore(this.watchedAt)).length
  }

  private hasRoom(): boolean {
    return this.memory === undefined || this.memory.hasRoom([...this.all])
  }

  private start(fn: string): FunctionIsolate {
    const entrypoint = this.entrypoints[fn]
    if (entrypoint === undefined) throw new Error(`no function ${fn}`)
    const isolate = new FunctionIsolate(fn, entrypoint, {
      memoryMb: this.options.limits.memoryMb,
      forwardingSecret: this.options.forwardingSecret,
      stackOrigin: this.options.stackOrigin,
      env: this.options.env,
      onLog: this.options.onLog,
      onGone: (gone) => this.forget(gone),
    })
    this.all.add(isolate)
    return isolate
  }

  private forget(gone: FunctionIsolate): void {
    this.all.delete(gone)
    if (!gone.isReady && this.copiesOf(gone.fn).length > 0) this.holdBack(gone.fn)
  }

  private holdBack(fn: string): void {
    this.noExtraUntil.set(fn, performance.now() + IDLE_MS)
  }

  /** The copies each function could do without: all but its oldest. */
  private extras(): FunctionIsolate[] {
    return [...this.all].filter((isolate) => !isolate.retired && this.copiesOf(isolate.fn)[0] !== isolate)
  }

  /** Its calls finish first. */
  private stopExtra(extra: FunctionIsolate, why: string): void {
    this.options.onEvent("info", `${extra.fn}: a copy stopped, ${why}`, extra.fn)
    extra.retire()
  }

  /** Not started again at once, or the memory would fill and empty over and over. */
  private stopForMemory(extra: FunctionIsolate, why: string): void {
    this.holdBack(extra.fn)
    this.stopExtra(extra, why)
  }

  /** Stops the extra copies that are idle and, while more copies are busy than there are cores, the newest one each time. */
  private tidy(now: number): void {
    if (now < this.tidiedAt + TIDY_MS) return
    this.tidiedAt = now
    for (const isolate of this.all) if (isolate.inflight > 0) isolate.usedAt = now
    for (const extra of this.extras()) if (now - extra.usedAt > this.idleMs) this.stopExtra(extra, "idle")
    this.crowdedLooks = this.coresNeeded() > this.cores ? this.crowdedLooks + 1 : 0
    const newest = this.crowdedLooks < CROWDED_LOOKS ? undefined : this.extras().at(-1)
    if (newest !== undefined) this.stopExtra(newest, "other functions need its core")
  }

  /** Looked at on every watch: a copy can take hundreds of megabytes in a second. */
  private watchMemory(): void {
    if (this.memory === undefined) return
    const newest = this.memory.isShort([...this.all]) ? this.extras().at(-1) : undefined
    if (newest !== undefined) this.stopForMemory(newest, "the worker is short of memory")
    this.guardContainer()
  }

  /**
   * Stops the isolate that holds the most when the container is about to be killed, and the next one if
   * memory still grows after that. Looks more often than the watch while the container is filling: five
   * functions that each take 200 MB fill what is left of a small one between two watches.
   */
  private guardContainer(): void {
    clearTimeout(this.guardTimer)
    if (this.memory === undefined || !this.memory.isFilling) return
    this.guardTimer = setTimeout(() => this.guardContainer(), GUARD_MS)
    const { grownMb } = this.memory
    if (!this.memory.isInDanger) this.guardStops = 0
    if (!this.memory.isInDanger || this.guardStops >= MAX_GUARD_STOPS || (performance.now() < this.reliefUntil && grownMb <= this.grownAtStopMb)) return
    const [largest] = [...this.all].filter((isolate) => isolate.killReason === undefined).sort((a, b) => this.estimateMb(b) - this.estimateMb(a))
    if (largest === undefined) return
    this.reliefUntil = performance.now() + RELIEF_MS
    this.grownAtStopMb = grownMb
    this.guardStops++
    this.stop(largest, "memory", "the worker was about to run out of memory, and it held the most")
  }

  /** What `isolate` holds. One that answers nothing may have grown since it last said, so it may hold all that no isolate reports. */
  private estimateMb(isolate: FunctionIsolate): number {
    if (isolate.silentMs(this.watchedAt) === 0 || this.memory === undefined) return isolate.heldMb
    const heldMb = [...this.all].reduce((sum, { heldMb }) => sum + heldMb, 0)
    return isolate.heldMb + Math.max(0, this.memory.grownMb - heldMb)
  }

  /** Shares out the CPU the process used since the last watch that no isolate reported, among the silent ones. */
  private chargeSilence(now: number): void {
    const silent = [...this.all].filter((isolate) => isolate.silentMs(now) > 0)
    let reportedMs = 0
    for (const isolate of this.all) reportedMs += isolate.takeReportedCpu()
    const shareMs = this.silentCpu.share(reportedMs, silent.length)
    for (const isolate of silent) isolate.addSilentCpu(shareMs)
  }

  private watch(): void {
    const now = performance.now()
    const heldUpMs = Math.max(0, now - this.watchedAt - POLL_MS)
    this.watchedAt = now
    for (const isolate of this.all) isolate.lastAnswerAt += heldUpMs
    this.chargeSilence(now)
    for (const isolate of this.all) {
      if (isolate.retiredAt !== undefined && now - isolate.retiredAt > this.retiredMs) isolate.kill()
      if (isBusy(isolate, now)) isolate.busyAt = now
      const breach = this.breach(isolate)
      if (breach === "retire") this.retire(isolate)
      else if (breach !== undefined) this.stop(isolate, breach.reason, breach.detail)
      isolate.ping()
    }
    this.watchMemory()
    this.tidy(now)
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
    if (cpuHardMs !== undefined && overspent(isolate, cpu, cpuHardMs)) return { reason: "cpu", detail: `${cpu.toFixed(0)} ms of CPU` }
    // Loading is not the function's CPU: before it has loaded only the hard limit applies, which is
    // what stops a module that loops at the top level. Without a soft limit the hard one retires too,
    // so no isolate gathers calls for ever.
    const retireAtMs = cpuSoftMs ?? cpuHardMs
    if (retireAtMs !== undefined && cpu >= retireAtMs && isolate.isReady && !isolate.retired) return "retire"
    return undefined
  }
}

/** CPU since the function loaded: what the isolate last reported, plus what its silence since then is charged as. */
function cpuMs(isolate: FunctionIsolate): number {
  return isolate.usage.cpuMs - isolate.cpuBaseMs + isolate.silentCharge(performance.now())
}

/** Whether one call has used `limitMs` of CPU. Before the function has loaded no call has begun, and its loading is held to the most an isolate may run. */
function overspent(isolate: FunctionIsolate, cpu: number, limitMs: number): boolean {
  return isolate.isReady ? isolate.sharedCpu.overspent(cpu + isolate.cpuBaseMs, limitMs) : cpu >= limitMs * MAX_SHARERS
}

/**
 * Beating from its timer again and again while a ping waits and its private port delivers nothing: a
 * swallowed heap-limit stop. An isolate blocked by a loop stops beating as well, and one with a queue
 * of calls before the ping is still being given them, so neither counts.
 */
function isDeaf(isolate: FunctionIsolate): boolean {
  return isolate.isReady && isolate.stuckBeats >= DEAF_BEATS && isolate.stuckForMs > DEAF_MS
}
