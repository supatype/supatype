import pg from "pg"

/**
 * Topic wake-ups.
 *
 * `pg_topics` sends `NOTIFY pg_topics_stamped, 'schema.topic'` after it stamps a batch of events.
 * This service holds one connection that listens for it and tells the clients that joined the topic's
 * reserved channel `supatype:topic:<name>` that there is something new to read. The nudge carries no
 * event data, so a missed one only costs a reader some latency: it reads the log anyway, on a timer.
 */

/** The channels a topic's wake-ups travel on. A declared channel may not start with it. */
export const TOPIC_CHANNEL_PREFIX = "supatype:topic:"

/** The event a wake-up is sent as, and the shape of its payload: `{ type: "stamped" }`. */
export const STAMPED_EVENT = "stamped"
export const STAMPED_PAYLOAD = { type: "stamped" } as const

/** The Postgres channel `pg_topics` notifies on. */
const NOTIFY_CHANNEL = "pg_topics_stamped"

/** The schema the engine puts topics in. */
const TOPICS_SCHEMA = "topics"

/** A topic's snake case name: what the engine makes of `order-events`. Also all that may reach SQL as a topic. */
const TOPIC_NAME = /^[a-z_][a-z0-9_]*$/

const MAX_TOPIC_NAME_LENGTH = 63

/** True for any name under the reserved prefix, valid or not: those are never an ordinary channel. */
export function isTopicChannel(channel: string): boolean {
  return channel.startsWith(TOPIC_CHANNEL_PREFIX)
}

/** The topic a reserved channel names, or null when the rest of the name is not a topic's. */
export function topicOfChannel(channel: string): string | null {
  if (!isTopicChannel(channel)) return null
  return validTopicName(channel.slice(TOPIC_CHANNEL_PREFIX.length))
}

function validTopicName(name: string): string | null {
  return name.length <= MAX_TOPIC_NAME_LENGTH && TOPIC_NAME.test(name) ? name : null
}

/** pg_topics only accepts queue tables named `<name>_q`, so the engine names a topic's table that way. */
const QUEUE_SUFFIX = "_q"

/**
 * The channel to wake for a `pg_topics_stamped` payload, or null for a payload that names no topic
 * here. The payload names the queue table, `topics.order_events_q`; the channel carries the topic
 * name the client knows, `supatype:topic:order_events`.
 */
export function channelOfStamp(payload: string): string | null {
  const prefix = `${TOPICS_SCHEMA}.`
  if (!payload.startsWith(prefix) || !payload.endsWith(QUEUE_SUFFIX)) return null
  const name = validTopicName(payload.slice(prefix.length, -QUEUE_SUFFIX.length))
  return name === null ? null : `${TOPIC_CHANNEL_PREFIX}${name}`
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
    return new PgTopicListener(() => new pg.Client({ connectionString: databaseUrl }), log)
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
