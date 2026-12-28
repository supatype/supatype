import { bytesToHex, randomBytes } from "@noble/hashes/utils.js"
import { callerFor, ConsumeWait, handlesByName, nextRows, type NudgeSource, type SchemaRpc } from "./consume-loop.js"
import { SupatypeError } from "./errors.js"
import { isArrayOf, isNumber, isShape, isString } from "./json.js"
import { queueErrorFrom } from "./queue-errors.js"
import type { SupatypeQueues } from "./types.js"

/**
 * `client.queues`: send to a queue and work its messages.
 *
 * Every call is one of the generated `queues.*` functions, run as the signed-in user over
 * PostgREST (`Content-Profile: queues`). The functions hold the access rules, so nothing here
 * decides who may do what: a refusal comes back as SQLSTATE 42501 and is raised as a
 * {@link QueuePermissionError}.
 */

/** The schema the generated functions live in. */
const QUEUES_SCHEMA = "queues"

/** The reserved realtime channel a queue's wake-ups arrive on: `supatype:queue:<snake_name>`. */
const NUDGE_PREFIX = "supatype:queue:"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface QueuesDeps {
  rpc: SchemaRpc
  nudges: NudgeSource
}

/** One received message. It is hidden from other consumers until `visibleAt`. */
export interface QueueMessage<TMessage> {
  /** Opaque: pass the message back to the batch rather than reading it. */
  readonly id: string
  /** The delivery count, 1 the first time. */
  readonly attempt: number
  readonly message: TMessage
  readonly sentAt: string
  /** When the message returns to the queue if it is not settled. */
  readonly visibleAt: string
}

/** A mark the queue could not apply, usually because the message's visibility had lapsed. */
export interface QueueSettleFailure {
  readonly id: string
  readonly error: string
}

/**
 * Messages received from a queue, and what to do with each. A mark is only recorded here until it
 * is sent: by `flush()`, or when the loop asks for the next batch or is left. The last mark on a
 * message wins.
 */
export interface QueueBatch<TMessage> {
  readonly messages: QueueMessage<TMessage>[]
  /** The message is done. */
  ack(message: QueueMessage<TMessage>): void
  /** Try it again: after the queue's backoff, or after `after`, such as `"1 minute"`. */
  retry(message: QueueMessage<TMessage>, options?: { after?: string | undefined }): void
  /** Never try it again: dead-letter it, with the reason. */
  dead(message: QueueMessage<TMessage>, reason?: string): void
  /** Keep it hidden for longer. Like every mark it takes effect once flushed. */
  renew(message: QueueMessage<TMessage>): void
  /** Send the marks now. Resolves with those that could not be applied. */
  flush(): Promise<QueueSettleFailure[]>
}

export interface SendOptions {
  /** How long before the message can be received, as interval text such as `"10 minutes"`. */
  delay?: string | undefined
}

export interface ConsumeQueueOptions {
  /** The most messages one batch holds, 1 to 1000. The server's default is 10. */
  batchSize?: number | undefined
  /** Ends the loop, even while it waits for a message. */
  signal?: AbortSignal | undefined
  /** Called for each mark that could not be applied, whichever flush sent it. */
  onUnapplied?: ((failure: QueueSettleFailure) => void) | undefined
}

/** One queue, as `client.queues.<name>`. */
export interface QueueHandle<TMessage> {
  /** The queue's name in snake case. */
  readonly name: string
  send(message: TMessage, options?: SendOptions): Promise<{ error: SupatypeError | null }>
  /**
   * Work the queue, at least once, alongside any number of other consumers.
   *
   * ```ts
   * for await (const batch of client.queues.sendWelcome.consume({ batchSize: 10 })) {
   *   for (const m of batch.messages) {
   *     try { await handle(m.message); batch.ack(m) }
   *     catch { batch.retry(m) }
   *   }
   * }
   * ```
   *
   * Leaving the loop on `break`, `return`, a throw or an abort sends the marks and gives back every
   * message still held. Throws {@link QueuePermissionError} when the caller may not receive.
   */
  consume(options?: ConsumeQueueOptions): AsyncGenerator<QueueBatch<TMessage>, void, void>
}

/** `client.queues`: typed from the generated {@link SupatypeQueues}, or any name with `unknown` messages before generating. */
export type QueuesApi = [keyof SupatypeQueues] extends [never]
  ? { readonly [name: string]: QueueHandle<unknown> }
  : {
      readonly [K in keyof SupatypeQueues]: SupatypeQueues[K] extends { message: infer M } ? QueueHandle<M> : never
    }

// ─── Wire shapes ─────────────────────────────────────────────────────────────

/** One entry of `queues.settle`'s `acks`. */
interface Mark {
  id: string
  kind: "ack" | "retry" | "dead" | "renew"
  after?: string
  reason?: string
}

const isAnything = (v: unknown): v is unknown => v !== undefined
const isReceiveRows = isArrayOf(
  isShape({ id: isString, attempt: isNumber, message: isAnything, sent_at: isString, visible_at: isString }),
)
const isFailures = isArrayOf(isShape({ id: isString, error: isString }))

/** A random v4 UUID. Not `crypto.randomUUID`, which a browser only has on a secure origin. */
function randomMemberId(): string {
  const bytes = randomBytes(16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytesToHex(bytes)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ─── Marks ───────────────────────────────────────────────────────────────────

/** The marks not sent yet, one per message. Flushes run one at a time, so no mark is sent twice. */
class Marks {
  private readonly pending = new Map<string, Mark>()
  private last: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly settle: (acks: Mark[]) => Promise<QueueSettleFailure[]>,
    private readonly onUnapplied: (failure: QueueSettleFailure) => void,
  ) {}

  set(mark: Mark): void {
    this.pending.set(mark.id, mark)
  }

  flush(): Promise<QueueSettleFailure[]> {
    const run = this.last.then(() => this.send())
    this.last = run.catch(() => undefined)
    return run
  }

  /** A mark stays pending until it has been sent, and one replaced meanwhile stays for the next flush. */
  private async send(): Promise<QueueSettleFailure[]> {
    const acks = [...this.pending.values()]
    if (acks.length === 0) return []
    const failures = await this.settle(acks)
    for (const mark of acks) if (this.pending.get(mark.id) === mark) this.pending.delete(mark.id)
    failures.forEach(this.onUnapplied)
    return failures
  }
}

// ─── One consumer ────────────────────────────────────────────────────────────

/** Everything one `consume` call holds: its member id, its marks and its wait. */
class QueueConsumer {
  private readonly member = randomMemberId()
  private readonly wait: ConsumeWait
  private readonly marks: Marks
  private readonly call: (fn: string, params: Record<string, unknown>) => Promise<unknown>

  constructor(
    private readonly deps: QueuesDeps,
    private readonly queue: string,
    private readonly options: ConsumeQueueOptions,
  ) {
    this.call = callerFor(deps.rpc, QUEUES_SCHEMA, queueErrorFrom)
    // A retried or lapsed message wakes nobody, so the backoff runs even with the nudge channel up.
    this.wait = new ConsumeWait(options.signal, null)
    this.marks = new Marks((acks) => this.settle(acks), (failure) => options.onUnapplied?.(failure))
  }

  private get base(): Record<string, unknown> {
    return { queue: this.queue, member: this.member }
  }

  start(): void {
    this.wait.start(this.deps.nudges, `${NUDGE_PREFIX}${this.queue}`)
  }

  /** Send the marks, then the next non-empty batch, or null once the caller's signal has aborted. */
  async next(): Promise<QueueBatch<unknown> | null> {
    await this.marks.flush()
    const messages = await nextRows(this.wait, () => this.receive())
    return messages === null ? null : this.batchOf(messages)
  }

  private async receive(): Promise<QueueMessage<unknown>[]> {
    const { batchSize } = this.options
    const rows = await this.call("receive", { ...this.base, ...(batchSize !== undefined && { max_messages: batchSize }) })
    if (!isReceiveRows(rows)) throw new SupatypeError({ message: `queues.receive answered with something that is not messages for ${this.queue}` })
    return rows.map((r) => ({ id: r.id, attempt: r.attempt, message: r.message, sentAt: r.sent_at, visibleAt: r.visible_at }))
  }

  private async settle(acks: Mark[]): Promise<QueueSettleFailure[]> {
    const failures = await this.call("settle", { ...this.base, acks })
    if (!isFailures(failures)) throw new SupatypeError({ message: `queues.settle answered with something that is not failures for ${this.queue}` })
    return failures
  }

  private batchOf(messages: QueueMessage<unknown>[]): QueueBatch<unknown> {
    const marks = this.marks
    return {
      messages,
      ack: ({ id }) => marks.set({ id, kind: "ack" }),
      retry: ({ id }, options) =>
        marks.set({ id, kind: "retry", ...(options?.after !== undefined && { after: options.after }) }),
      dead: ({ id }, reason) => marks.set({ id, kind: "dead", ...(reason !== undefined && { reason }) }),
      renew: ({ id }) => marks.set({ id, kind: "renew" }),
      flush: () => marks.flush(),
    }
  }

  /**
   * Send what is marked and give back the rest. A failure here is not the caller's: the messages
   * return by themselves when their visibility runs out.
   */
  async close(): Promise<void> {
    this.wait.stop()
    await this.marks.flush().catch(() => undefined)
    await this.call("release", this.base).catch(() => undefined)
  }
}

// ─── The client ──────────────────────────────────────────────────────────────

function queueHandle(deps: QueuesDeps, name: string): QueueHandle<unknown> {
  return {
    name,
    async send(message, options) {
      const params = { queue: name, message, ...(options?.delay !== undefined && { delay: options.delay }) }
      const { error } = await deps.rpc("send", params, { schema: QUEUES_SCHEMA })
      return { error: error === null ? null : queueErrorFrom(error) }
    },
    async *consume(options = {}) {
      const consumer = new QueueConsumer(deps, name, options)
      try {
        consumer.start()
        for (let batch = await consumer.next(); batch !== null; batch = await consumer.next()) yield batch
      } finally {
        await consumer.close()
      }
    },
  }
}

/** `client.queues`: a handle per property read, named in snake case. */
export function createQueues(deps: QueuesDeps): QueuesApi {
  return handlesByName<QueuesApi, QueueHandle<unknown>>((name) => queueHandle(deps, name))
}
