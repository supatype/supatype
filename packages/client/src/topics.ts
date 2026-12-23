import { SupatypeError, topicErrorFrom } from "./errors.js"
import { isArrayOf, isNumber, isShape, isString } from "./json.js"
import type { ChannelStatus, RealtimeClient } from "./realtime.js"
import type { RpcOptions, SupatypeTopics } from "./types.js"

/**
 * `client.topics`: publish to a topic and read it as a consumer group.
 *
 * Every call is one of the generated `topics.*` functions, run as the signed-in user over
 * PostgREST (`Content-Profile: topics`). The functions hold the access rules, so nothing here
 * decides who may do what: a refusal comes back as SQLSTATE 42501 and is raised as a
 * {@link TopicPermissionError}.
 */

/** The schema the generated functions live in. */
const TOPICS_SCHEMA = "topics"

/** The reserved realtime channel a topic's wake-ups arrive on: `supatype:topic:<snake_name>`. */
const NUDGE_PREFIX = "supatype:topic:"

/** The broadcast event the realtime service sends when a topic has been stamped. */
const NUDGE_EVENT = "stamped"

/** The shortest wait between reads while the socket is down. */
export const POLL_MIN_MS = 1_000

/** The longest wait between reads while the socket is down. */
export const POLL_MAX_MS = 30_000

/** How long a consumer waits for a nudge before reading anyway: a nudge can be missed, never relied on. */
const SAFETY_POLL_MS = 30_000

/** How often the lease is renewed. The server's lease is 30 seconds. */
const RENEW_MS = 10_000

/** The next wait of a poll that found nothing: double, up to the ceiling. */
export function nextPollDelay(current: number): number {
  return Math.min(current * 2, POLL_MAX_MS)
}

// ─── Types ───────────────────────────────────────────────────────────────────

/** One call to a `topics.*` function. What `createClient` wires to `rpc` with the `topics` profile. */
export type TopicsRpc = (
  fn: string,
  params: Record<string, unknown>,
  options?: RpcOptions | undefined,
) => Promise<{ data: unknown; error: SupatypeError | null }>

/** A live watch on one topic's nudge channel. */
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

export interface TopicsDeps {
  rpc: TopicsRpc
  nudges: NudgeSource
}

export interface ConsumeOptions<TGroup extends string = string> {
  /** The consumer group. It must be declared on the topic for a non-service caller. */
  group: TGroup
  /** The most events one batch holds. The server's default is 100. */
  batchSize?: number | undefined
  /** Ends the loop, even while it waits for an event. */
  signal?: AbortSignal | undefined
}

/** Events read from a topic. Committing them moves the group past them. */
export interface TopicBatch<TEvent> {
  /** In the order the server returned them: publish order within each band. */
  readonly events: TEvent[]
  /** Record that every event in this batch is handled. Until then the batch is delivered again. */
  commit(): Promise<void>
}

/** One topic, as `client.topics.<name>`. */
export interface TopicHandle<TEvent, TGroup extends string = string> {
  /** The topic's name in snake case. */
  readonly name: string
  publish(event: TEvent): Promise<{ error: SupatypeError | null }>
  /**
   * Read the topic as a consumer group, at least once.
   *
   * ```ts
   * for await (const batch of client.topics.orderEvents.consume({ group: "fulfilment" })) {
   *   for (const event of batch.events) handle(event)
   *   await batch.commit()
   * }
   * ```
   *
   * Takes the group's lease (one reader per group: a second one gets a {@link TopicGroupBusyError}),
   * renews it while it runs and gives it up on `break`, `return` or a throw. Throws
   * {@link TopicPermissionError} when the caller may not subscribe or the group is not declared.
   */
  consume(options: ConsumeOptions<TGroup>): AsyncGenerator<TopicBatch<TEvent>, void, void>
}

/** `client.topics`: typed from the generated {@link SupatypeTopics}, or any name with `unknown` events before generating. */
export type TopicsApi = [keyof SupatypeTopics] extends [never]
  ? { readonly [name: string]: TopicHandle<unknown> }
  : {
      readonly [K in keyof SupatypeTopics]: SupatypeTopics[K] extends { event: infer E; groups: infer G extends string }
        ? TopicHandle<E, G>
        : never
    }

// ─── Names ───────────────────────────────────────────────────────────────────

/** `orderEvents` and `order-events` both name the topic `order_events`. */
export function snakeName(property: string): string {
  return property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/-/g, "_")
}

// ─── Wire shapes ─────────────────────────────────────────────────────────────

/** One row of `topics.read`. `log_offset` is a bigint, so it may arrive as text. */
interface ReadRow {
  band: number
  log_offset: number | string
  event: unknown
}

const isOffset = (v: unknown): v is number | string => isNumber(v) || isString(v)
const isAnything = (v: unknown): v is unknown => v !== undefined
const isReadRows = isArrayOf(isShape({ band: isNumber, log_offset: isOffset, event: isAnything }))

/** The next offset to read in each band after `rows`: the highest offset seen, plus one. */
function positionsAfter(rows: readonly ReadRow[]): Record<string, number> {
  const positions: Record<string, number> = {}
  for (const { band, log_offset } of rows) {
    const next = Number(log_offset) + 1
    if (next > (positions[String(band)] ?? -1)) positions[String(band)] = next
  }
  return positions
}

// ─── Waiting ─────────────────────────────────────────────────────────────────

/** A wait that a nudge, a lost lease or an abort can cut short, and that remembers a nudge it was not yet waiting for. */
class Wakeup {
  private pending = false
  private wake: (() => void) | null = null

  poke(): void {
    this.pending = true
    this.wake?.()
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

// ─── One consumer ────────────────────────────────────────────────────────────

/** Everything one `consume` call holds: the lease, its renewal, the nudge watch and the poll backoff. */
class Consumer {
  private lease = ""
  private nudge: NudgeHandle | null = null
  private renewal: ReturnType<typeof setInterval> | null = null
  private renewing = false
  private lost: SupatypeError | null = null
  private delay = POLL_MIN_MS
  private readonly wakeup = new Wakeup()
  private closed = false

  constructor(
    private readonly deps: TopicsDeps,
    private readonly topic: string,
    private readonly options: ConsumeOptions,
  ) {}

  private call(fn: string, params: Record<string, unknown>): Promise<unknown> {
    return this.deps.rpc(fn, params, { schema: TOPICS_SCHEMA, idempotent: true }).then(({ data, error }) => {
      if (error !== null) throw topicErrorFrom(error)
      return data
    })
  }

  private get base(): Record<string, unknown> {
    return { topic: this.topic, group_name: this.options.group }
  }

  /** Take the lease, then start renewing it and listening for wake-ups. */
  async start(): Promise<void> {
    this.lease = await this.claim()
    this.nudge = this.deps.nudges.watch(`${NUDGE_PREFIX}${this.topic}`, () => this.wakeup.poke())
    this.renewal = setInterval(() => void this.renew(), RENEW_MS)
    this.options.signal?.addEventListener("abort", this.onAbort)
  }

  private readonly onAbort = (): void => {
    this.closed = true
    this.wakeup.poke()
  }

  private async claim(): Promise<string> {
    const lease = await this.call("claim", this.base)
    if (!isString(lease)) throw new SupatypeError({ message: `topics.claim answered with no lease for ${this.topic}` })
    return lease
  }

  /**
   * Extend the lease this consumer holds, keeping its id. A second claim would take a new lease,
   * and a read or commit already sent with the old id would then be refused as not held.
   */
  private async renew(): Promise<void> {
    if (this.renewing || this.closed) return
    this.renewing = true
    try {
      await this.call("hold", { ...this.base, lease: this.lease })
    } catch (e) {
      this.lost = e instanceof SupatypeError ? e : new SupatypeError({ message: "could not renew the lease" }, { cause: e })
      this.wakeup.poke()
    } finally {
      this.renewing = false
    }
  }

  /** The next non-empty batch, or null once the caller's signal has aborted. */
  async next(): Promise<TopicBatch<unknown> | null> {
    for (;;) {
      if (this.lost !== null) throw this.lost
      if (this.closed) return null
      const rows = await this.read()
      if (rows.length > 0) {
        this.delay = POLL_MIN_MS
        return this.batchOf(rows)
      }
      await this.idle()
    }
  }

  private async read(): Promise<ReadRow[]> {
    const params = { ...this.base, lease: this.lease, ...(this.options.batchSize !== undefined && { max_events: this.options.batchSize }) }
    const rows = await this.call("read", params)
    if (!isReadRows(rows)) throw new SupatypeError({ message: `topics.read answered with something that is not events for ${this.topic}` })
    return rows
  }

  /** With the nudge channel up, wait for it (and read anyway now and then); without it, poll with a backoff. */
  private async idle(): Promise<void> {
    if (this.nudge?.healthy() === true) {
      this.delay = POLL_MIN_MS
      await this.wakeup.wait(SAFETY_POLL_MS)
      return
    }
    const wait = this.delay
    this.delay = nextPollDelay(this.delay)
    await this.wakeup.wait(wait)
  }

  private batchOf(rows: ReadRow[]): TopicBatch<unknown> {
    const positions = positionsAfter(rows)
    let committed = false
    return {
      events: rows.map((r) => r.event),
      commit: async () => {
        if (committed) return
        await this.call("commit", { ...this.base, lease: this.lease, positions })
        committed = true
      },
    }
  }

  /** Give the lease up. Its failure is not the caller's: the lease runs out by itself. */
  async close(): Promise<void> {
    this.closed = true
    this.options.signal?.removeEventListener("abort", this.onAbort)
    if (this.renewal !== null) clearInterval(this.renewal)
    this.nudge?.stop()
    if (this.lease === "") return
    await this.call("release", { ...this.base, lease: this.lease }).catch(() => undefined)
  }
}

// ─── The client ──────────────────────────────────────────────────────────────

function topicHandle(deps: TopicsDeps, name: string): TopicHandle<unknown> {
  return {
    name,
    async publish(event) {
      const { error } = await deps.rpc("publish", { topic: name, event }, { schema: TOPICS_SCHEMA })
      return { error: error === null ? null : topicErrorFrom(error) }
    },
    async *consume(options) {
      const consumer = new Consumer(deps, name, options)
      try {
        await consumer.start()
        for (let batch = await consumer.next(); batch !== null; batch = await consumer.next()) yield batch
      } finally {
        await consumer.close()
      }
    },
  }
}

/**
 * The boundary between the proxy, which answers for any name, and the `TopicsApi` the generated
 * `SupatypeTopics` declares. That a name is declared is the generated schema's claim, which nothing
 * at runtime can check: an undeclared name is the server's to refuse.
 */
function isTopicsApi(_value: object): _value is TopicsApi {
  return true
}

/** `client.topics`: a handle per property read, named in snake case. */
export function createTopics(deps: TopicsDeps): TopicsApi {
  const handles = new Map<string, TopicHandle<unknown>>()
  const proxy = new Proxy({}, {
    get(_target, property) {
      // `await client.topics` and a debugger's inspection read symbols and `then`: they name no topic.
      if (typeof property !== "string" || property === "then") return undefined
      const name = snakeName(property)
      let handle = handles.get(name)
      if (handle === undefined) {
        handle = topicHandle(deps, name)
        handles.set(name, handle)
      }
      return handle
    },
  })
  if (!isTopicsApi(proxy)) throw new Error("unreachable")
  return proxy
}

// ─── Wake-ups over realtime ──────────────────────────────────────────────────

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
