import {
  callerFor,
  ConsumeWait,
  handlesByName,
  nextRows,
  type NudgeSource,
  type SchemaRpc,
} from "./consume-loop.js"
import { SupatypeError, topicErrorFrom } from "./errors.js"
import { isArrayOf, isNumber, isShape, isString } from "./json.js"
import type { SupatypeTopics } from "./types.js"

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

/** How long a consumer waits for a nudge before reading anyway: a nudge can be missed, never relied on. */
const SAFETY_POLL_MS = 30_000

/** How often the lease is renewed. The server's lease is 30 seconds. */
const RENEW_MS = 10_000

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TopicsDeps {
  rpc: SchemaRpc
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

// ─── One consumer ────────────────────────────────────────────────────────────

/** Everything one `consume` call holds: the lease, its renewal and its wait. */
class Consumer {
  private lease = ""
  private renewal: ReturnType<typeof setInterval> | null = null
  private renewing = false
  private lost: SupatypeError | null = null
  private readonly wait: ConsumeWait
  private readonly call: (fn: string, params: Record<string, unknown>) => Promise<unknown>

  constructor(
    private readonly deps: TopicsDeps,
    private readonly topic: string,
    private readonly options: ConsumeOptions,
  ) {
    this.call = callerFor(deps.rpc, TOPICS_SCHEMA, topicErrorFrom)
    this.wait = new ConsumeWait(options.signal, SAFETY_POLL_MS)
  }

  private get base(): Record<string, unknown> {
    return { topic: this.topic, group_name: this.options.group }
  }

  /** Take the lease, then start renewing it and listening for wake-ups. */
  async start(): Promise<void> {
    this.lease = await this.claim()
    this.wait.start(this.deps.nudges, `${NUDGE_PREFIX}${this.topic}`)
    this.renewal = setInterval(() => void this.renew(), RENEW_MS)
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
    if (this.renewing || this.wait.aborted) return
    this.renewing = true
    try {
      await this.call("hold", { ...this.base, lease: this.lease })
    } catch (e) {
      this.lost = e instanceof SupatypeError ? e : new SupatypeError({ message: "could not renew the lease" }, { cause: e })
      this.wait.poke()
    } finally {
      this.renewing = false
    }
  }

  /** The next non-empty batch, or null once the caller's signal has aborted. */
  async next(): Promise<TopicBatch<unknown> | null> {
    const rows = await nextRows(this.wait, () => this.read(), () => {
      if (this.lost !== null) throw this.lost
    })
    return rows === null ? null : this.batchOf(rows)
  }

  private async read(): Promise<ReadRow[]> {
    const params = { ...this.base, lease: this.lease, ...(this.options.batchSize !== undefined && { max_events: this.options.batchSize }) }
    const rows = await this.call("read", params)
    if (!isReadRows(rows)) throw new SupatypeError({ message: `topics.read answered with something that is not events for ${this.topic}` })
    return rows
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
    if (this.renewal !== null) clearInterval(this.renewal)
    this.wait.stop()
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

/** `client.topics`: a handle per property read, named in snake case. */
export function createTopics(deps: TopicsDeps): TopicsApi {
  return handlesByName<TopicsApi, TopicHandle<unknown>>((name) => topicHandle(deps, name))
}
