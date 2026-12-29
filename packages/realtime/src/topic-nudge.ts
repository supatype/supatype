import pg from "pg"
import { SHORT_QUERY_SETTINGS } from "./db-connection.js"

/**
 * Topic and queue wake-ups.
 *
 * `pg_topics` sends `NOTIFY pg_topics_stamped, 'schema.topic'` after it stamps a batch. A topic and a
 * queue are both `pg_topics` topics, told apart by their schema. This service holds one connection
 * that listens, and tells the clients that joined the reserved channel `supatype:topic:<name>` or
 * `supatype:queue:<name>` that there is something new to read. The nudge carries no data, so a
 * missed one only costs a reader some latency: it reads anyway, on a timer.
 */

/** The channels a topic's wake-ups travel on. A declared channel may not start with it. */
export const TOPIC_CHANNEL_PREFIX = "supatype:topic:"

/** The channels a queue's wake-ups travel on. A declared channel may not start with it. */
export const QUEUE_CHANNEL_PREFIX = "supatype:queue:"

/** The event a wake-up is sent as, and the shape of its payload: `{ type: "stamped" }`. */
export const STAMPED_EVENT = "stamped"
export const STAMPED_PAYLOAD = { type: "stamped" } as const

/** The Postgres channel `pg_topics` notifies on, for topics and queues alike. */
const NOTIFY_CHANNEL = "pg_topics_stamped"

/** What a reserved channel carries wake-ups for. */
export type ReservedKind = "topic" | "queue"

/** Each kind's channel prefix, and the schema the engine puts its `pg_topics` topics in. */
const RESERVED = [
  { kind: "topic", prefix: TOPIC_CHANNEL_PREFIX, schema: "topics" },
  { kind: "queue", prefix: QUEUE_CHANNEL_PREFIX, schema: "queues" },
] as const

/** A snake case name: what the engine makes of `order-events`. Also all that may reach SQL as a name. */
const RESERVED_NAME = /^[a-z_][a-z0-9_]*$/

const MAX_NAME_LENGTH = 63

/** A channel under a reserved prefix. `name` is null when the rest is not a topic's or queue's name. */
export interface ReservedChannel {
  kind: ReservedKind
  name: string | null
}

/** What a channel under a reserved prefix is, or null for an ordinary channel. */
export function reservedChannel(channel: string): ReservedChannel | null {
  const found = RESERVED.find(({ prefix }) => channel.startsWith(prefix))
  return found === undefined ? null : { kind: found.kind, name: validName(channel.slice(found.prefix.length)) }
}

function validName(name: string): string | null {
  return name.length <= MAX_NAME_LENGTH && RESERVED_NAME.test(name) ? name : null
}

/** pg_topics only accepts tables named `<name>_q`, so the engine names a topic's and a queue's that way. */
const TABLE_SUFFIX = "_q"

/**
 * The channel to wake for a `pg_topics_stamped` payload, or null for a payload that names nothing
 * here. The payload names the table, such as `queues.send_welcome_q`; the channel carries the name
 * the client knows, `supatype:queue:send_welcome`.
 */
export function channelOfStamp(payload: string): string | null {
  const found = RESERVED.find(({ schema }) => payload.startsWith(`${schema}.`))
  if (found === undefined || !payload.endsWith(TABLE_SUFFIX)) return null
  const name = validName(payload.slice(found.schema.length + 1, -TABLE_SUFFIX.length))
  return name === null ? null : `${found.prefix}${name}`
}

// ─── The listening connection ────────────────────────────────────────────────

/** Where stamps come from. The server takes one so a test can stand in for the database. */
export interface TopicStampSource {
  /** Begin listening; `onStamp` gets each notification's payload (`schema.topic`). */
  start(onStamp: (payload: string) => void): void
  stop(): Promise<void>
}

/** What the listener uses of a Postgres client, which `pg.Client` satisfies. */
export interface ListenerClient {
  connect(): Promise<unknown>
  query(sql: string): Promise<unknown>
  end(): Promise<void>
  on(event: "notification", listener: (message: { channel: string; payload?: string | undefined }) => void): this
  on(event: "error", listener: (err: Error) => void): this
  on(event: "end", listener: () => void): this
}

const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 30_000

/**
 * A dedicated connection running `LISTEN pg_topics_stamped`, kept alive.
 *
 * Its own connection and not a pooled one: a LISTEN lives and dies with its session, so a pooled
 * connection handed back and reused would drop it silently. When the connection is lost it is
 * replaced after a wait that doubles from one second to thirty, for as long as the service runs.
 */
export class PgTopicListener implements TopicStampSource {
  private onStamp: (payload: string) => void = () => {}
  private client: ListenerClient | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private delay = RETRY_MIN_MS
  private stopped = true
  private down = false

  constructor(
    private readonly connect: () => ListenerClient,
    private readonly log: (message: string) => void,
  ) {}

  /** A listener on `databaseUrl`. */
  static forDatabase(databaseUrl: string, log: (message: string) => void): PgTopicListener {
    // Keepalive is what notices a dead server here: once listening, this connection only reads.
    return new PgTopicListener(() => new pg.Client({ connectionString: databaseUrl, ...SHORT_QUERY_SETTINGS }), log)
  }

  start(onStamp: (payload: string) => void): void {
    this.onStamp = onStamp
    this.stopped = false
    void this.attempt()
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const client = this.client
    this.client = null
    await client?.end().catch(() => undefined)
  }

  private async attempt(): Promise<void> {
    const client = this.connect()
    this.client = client
    client.on("notification", (message) => {
      if (message.channel === NOTIFY_CHANNEL && message.payload !== undefined) this.onStamp(message.payload)
    })
    const lost = (): void => this.lose(client)
    client.on("error", lost)
    client.on("end", lost)
    try {
      await client.connect()
      await client.query(`LISTEN ${NOTIFY_CHANNEL}`)
      this.delay = RETRY_MIN_MS
      this.down = false
    } catch {
      this.lose(client)
    }
  }

  /** Replace a connection that is gone, once however many ways it reports that. */
  private lose(client: ListenerClient): void {
    if (this.stopped || this.client !== client) return
    this.client = null
    void client.end().catch(() => undefined)
    if (!this.down) this.log("topic wake-ups are down: lost the LISTEN connection; retrying")
    this.down = true
    const wait = this.delay
    this.delay = Math.min(this.delay * 2, RETRY_MAX_MS)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.attempt()
    }, wait)
  }
}
