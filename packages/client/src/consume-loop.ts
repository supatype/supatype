import type { SupatypeError } from "./errors.js"
import type { ChannelStatus, RealtimeClient } from "./realtime.js"
import type { RpcOptions } from "./types.js"

/**
 * What `client.topics` and `client.queues` share: calling the generated functions, naming, and the
 * wait between reads (the realtime nudge, the poll backoff and the caller's `signal`).
 */

/** The broadcast event the realtime service sends when there is something new to read. */
const NUDGE_EVENT = "stamped"

/** The shortest wait of the poll backoff. */
export const POLL_MIN_MS = 1_000

/** The longest wait of the poll backoff. */
export const POLL_MAX_MS = 30_000

/** The next wait of a poll that found nothing: double, up to the ceiling. */
export function nextPollDelay(current: number): number {
  return Math.min(current * 2, POLL_MAX_MS)
}

// ─── Calling ─────────────────────────────────────────────────────────────────

/** One call to a generated function. What `createClient` wires to `rpc` with the schema's profile. */
export type SchemaRpc = (
  fn: string,
  params: Record<string, unknown>,
  options?: RpcOptions | undefined,
) => Promise<{ data: unknown; error: SupatypeError | null }>

/** `rpc` bound to one schema, throwing what `errorFrom` makes of a refusal. Every call may be resent. */
export function callerFor(
  rpc: SchemaRpc,
  schema: string,
  errorFrom: (error: SupatypeError) => SupatypeError,
): (fn: string, params: Record<string, unknown>) => Promise<unknown> {
  return async (fn, params) => {
    const { data, error } = await rpc(fn, params, { schema, idempotent: true })
    if (error !== null) throw errorFrom(error)
    return data
  }
}

// ─── Names ───────────────────────────────────────────────────────────────────

/** `orderEvents` and `order-events` both name `order_events`. */
export function snakeName(property: string): string {
  return property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/-/g, "_")
}

/**
 * The boundary between the proxy, which answers for any name, and the API type the generated schema
 * declares. That a name is declared is the schema's claim, which nothing at runtime can check: an
 * undeclared name is the server's to refuse.
 */
function isDeclaredApi<TApi extends object>(_value: object): _value is TApi {
  return true
}

/** `client.topics` or `client.queues`: a handle per property read, named in snake case and made once. */
export function handlesByName<TApi extends object, THandle>(make: (name: string) => THandle): TApi {
  const handles = new Map<string, THandle>()
  const proxy = new Proxy({}, {
    get(_target, property) {
      // `await client.topics` and a debugger's inspection read symbols and `then`: they name nothing.
      if (typeof property !== "string" || property === "then") return undefined
      const name = snakeName(property)
      let handle = handles.get(name)
      if (handle === undefined) {
        handle = make(name)
        handles.set(name, handle)
      }
      return handle
    },
  })
  if (!isDeclaredApi<TApi>(proxy)) throw new Error("unreachable")
  return proxy
}

// ─── Wake-ups ────────────────────────────────────────────────────────────────

/** A live watch on one nudge channel. */
export interface NudgeHandle {
  /** True while a nudge would arrive: the socket is up and the channel joined. */
  healthy(): boolean
  stop(): void
}

/** Where wake-ups come from: the realtime channel in the client, a hand-driven one in a test. */
export interface NudgeSource {
  /** Join `channel` and call `onNudge` for each wake-up, and once whenever the channel (re)joins. */
  watch(channel: string, onNudge: () => void): NudgeHandle
}

/** The nudge source backed by the client's realtime socket. */
export function nudgeSource(realtime: Pick<RealtimeClient, "channel" | "isConnected">): NudgeSource {
  return {
    watch(channel, onNudge) {
      let status: ChannelStatus = "SUBSCRIBING"
      const subscription = realtime
        .channel(channel)
        .onBroadcast(NUDGE_EVENT, () => onNudge())
        .subscribe((next) => {
          status = next
          // Back up after an outage: anything stamped meanwhile sent no nudge this reader heard.
          if (next === "SUBSCRIBED") onNudge()
        })
      return {
        healthy: () => realtime.isConnected && status === "SUBSCRIBED",
        stop: () => subscription.unsubscribe(),
      }
    },
  }
}

// ─── Waiting ─────────────────────────────────────────────────────────────────

/** A wait that can be cut short, and that remembers a poke it was not yet waiting for. */
class Wakeup {
  private pending = false
  private wake: (() => void) | null = null

  poke(): void {
    this.pending = true
    this.wake?.()
  }

  /** Forget a poke that what is about to be read already answers. */
  clear(): void {
    this.pending = false
  }

  async wait(ms: number): Promise<void> {
    if (this.pending) {
      this.pending = false
      return
    }
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.wake = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.wake = done
    })
    this.pending = false
  }
}

/** The wait between two reads of one consumer: its nudge watch, poll backoff and `signal`. */
export class ConsumeWait {
  private readonly wakeup = new Wakeup()
  private nudge: NudgeHandle | null = null
  private delay = POLL_MIN_MS

  constructor(
    private readonly signal: AbortSignal | undefined,
    /**
     * How long to wait while the nudge channel is up, or null to keep the poll backoff then too,
     * for a source whose work can become ready without a nudge.
     */
    private readonly healthyWaitMs: number | null,
  ) {}

  get aborted(): boolean {
    return this.signal?.aborted === true
  }

  /** Cut the current wait short, or the next one when none is running. */
  readonly poke = (): void => this.wakeup.poke()

  /** Call before each read: a nudge from here on is for something the read may miss. */
  reading(): void {
    this.wakeup.clear()
  }

  start(nudges: NudgeSource, channel: string): void {
    this.nudge = nudges.watch(channel, this.poke)
    this.signal?.addEventListener("abort", this.poke)
  }

  /** Something arrived: the next empty read starts the backoff again. */
  reset(): void {
    this.delay = POLL_MIN_MS
  }

  async idle(): Promise<void> {
    if (this.healthyWaitMs !== null && this.nudge?.healthy() === true) {
      this.reset()
      await this.wakeup.wait(this.healthyWaitMs)
      return
    }
    const wait = this.delay
    this.delay = nextPollDelay(this.delay)
    await this.wakeup.wait(wait)
  }

  stop(): void {
    this.signal?.removeEventListener("abort", this.poke)
    this.nudge?.stop()
  }
}

/**
 * Read until there is something, waiting in between. Null once the signal has aborted. `check` runs
 * before each read and throws to end the loop.
 */
export async function nextRows<TRow>(
  wait: ConsumeWait,
  read: () => Promise<TRow[]>,
  check: () => void = () => {},
): Promise<TRow[] | null> {
  for (;;) {
    check()
    if (wait.aborted) return null
    wait.reading()
    const rows = await read()
    if (wait.aborted) return null
    if (rows.length > 0) {
      wait.reset()
      return rows
    }
    await wait.idle()
  }
}
