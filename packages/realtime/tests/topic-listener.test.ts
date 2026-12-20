import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PgTopicListener, type ListenerClient } from "../src/topic-nudge.js"

/**
 * The connection that runs `LISTEN pg_topics_stamped`: what it sends, what it passes on, and how it
 * comes back after the database drops it.
 */

class FakeClient extends EventEmitter implements ListenerClient {
  readonly queries: string[] = []
  connected = false
  ended = false
  connectError: Error | null = null

  async connect(): Promise<void> {
    if (this.connectError !== null) throw this.connectError
    this.connected = true
  }

  async query(sql: string): Promise<unknown> {
    this.queries.push(sql)
    return { rows: [] }
  }

  async end(): Promise<void> {
    this.ended = true
  }

  notify(channel: string, payload: string | undefined): void {
    this.emit("notification", { channel, payload })
  }
}

let clients: FakeClient[]
let stamps: string[]
let listener: PgTopicListener

function make(prepare: (client: FakeClient, index: number) => void = () => {}): void {
  clients = []
  stamps = []
  listener = new PgTopicListener(
    () => {
      const client = new FakeClient()
      prepare(client, clients.length)
      clients.push(client)
      return client
    },
    () => {},
  )
}

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(async () => {
  await listener.stop()
  vi.useRealTimers()
})

describe("PgTopicListener", () => {
  it("runs LISTEN pg_topics_stamped on its own connection", async () => {
    make()
    listener.start((p) => stamps.push(p))
    await flush()

    expect(clients).toHaveLength(1)
    expect(clients[0]?.queries).toEqual(["LISTEN pg_topics_stamped"])
  })

  it("passes on the payload of a pg_topics_stamped notification and nothing else", async () => {
    make()
    listener.start((p) => stamps.push(p))
    await flush()

    clients[0]?.notify("pg_topics_stamped", "topics.order_events")
    clients[0]?.notify("some_other_channel", "topics.order_events")
    clients[0]?.notify("pg_topics_stamped", undefined)

    expect(stamps).toEqual(["topics.order_events"])
  })

  it("reconnects and listens again after the connection errors, backing off", async () => {
    make()
    listener.start((p) => stamps.push(p))
    await flush()

    clients[0]?.emit("error", new Error("terminating connection"))
    expect(clients[0]?.ended).toBe(true)
    await vi.advanceTimersByTimeAsync(900)
    expect(clients).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(clients).toHaveLength(2)
    expect(clients[1]?.queries).toEqual(["LISTEN pg_topics_stamped"])

    clients[1]?.notify("pg_topics_stamped", "topics.order_events")
    expect(stamps).toEqual(["topics.order_events"])
  })

  it("reconnects when the connection ends without an error", async () => {
    make()
    listener.start((p) => stamps.push(p))
    await flush()

    clients[0]?.emit("end")
    await vi.advanceTimersByTimeAsync(1100)
    expect(clients).toHaveLength(2)
  })

  it("keeps trying while the database is down, doubling the wait up to a ceiling", async () => {
    make((client) => {
      client.connectError = new Error("ECONNREFUSED")
    })
    listener.start((p) => stamps.push(p))
    await flush()
    expect(clients).toHaveLength(1)

    // Attempts at 0, 1s, 3s, 7s, 15s, 31s, 61s, 91s: waits of 1, 2, 4, 8, 16, then 30 each time.
    await vi.advanceTimersByTimeAsync(1100)
    expect(clients).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(2100)
    expect(clients).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(4100 + 8100 + 16_100)
    expect(clients).toHaveLength(6)
    await vi.advanceTimersByTimeAsync(30_100)
    expect(clients).toHaveLength(7)
    await vi.advanceTimersByTimeAsync(30_100)
    expect(clients).toHaveLength(8)
  })

  it("does not reconnect after stop, and closes its connection", async () => {
    make()
    listener.start((p) => stamps.push(p))
    await flush()

    await listener.stop()
    clients[0]?.emit("error", new Error("gone"))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(clients).toHaveLength(1)
    expect(clients[0]?.ended).toBe(true)
  })
})
