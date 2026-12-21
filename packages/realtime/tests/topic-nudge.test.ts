import { afterEach, describe, expect, it } from "vitest"
import { RealtimeServer } from "../src/server.js"
import type { TopicStampSource } from "../src/topic-nudge.js"
import type { ServerMessage } from "../src/types.js"
import { ANY_PORT, anonKey, connect, serviceToken, settle, testEnv, userToken, type Peer } from "./fixtures/socket.js"
import { FakeChannelDb } from "./fixtures/fake-channel-db.js"

/**
 * Topic wake-ups: the reserved channel `supatype:topic:<name>`, who may join it, and what the
 * service sends on it when the database says a topic was stamped.
 */

const WORKER = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const CHANNEL = "supatype:topic:order_events"

/** A stamp source the test drives: `emit` is the database's NOTIFY. */
class FakeStamps implements TopicStampSource {
  private onStamp: ((payload: string) => void) | null = null
  started = 0
  stopped = 0

  start(onStamp: (payload: string) => void): void {
    this.started++
    this.onStamp = onStamp
  }

  async stop(): Promise<void> {
    this.stopped++
  }

  emit(payload: string): void {
    this.onStamp?.(payload)
  }
}

interface Harness {
  server: RealtimeServer
  db: FakeChannelDb
  stamps: FakeStamps
  open: (token?: string) => Promise<Peer>
}

const running: Array<{ server: RealtimeServer; peers: Peer[] }> = []

async function harness(): Promise<Harness> {
  const db = new FakeChannelDb()
  // The topic is open to the worker user and to nobody else.
  db.topicRules.set("order_events", (claims) => claims?.sub === WORKER)
  const stamps = new FakeStamps()
  const server = new RealtimeServer(testEnv(ANY_PORT), { channelDb: db, topicStamps: stamps })
  await server.start()
  const peers: Peer[] = []
  running.push({ server, peers })
  return {
    server,
    db,
    stamps,
    open: async (token) => {
      const peer = await connect(server.port, token)
      peers.push(peer)
      return peer
    },
  }
}

afterEach(async () => {
  for (const { server, peers } of running.splice(0)) {
    for (const peer of peers) peer.close()
    await server.stop()
  }
})

let refs = 0

async function join(peer: Peer, channel: string): Promise<ServerMessage> {
  const ref = `join-${++refs}`
  peer.send({ type: "subscribe", channel, ref })
  return peer.next((m) => m.type === "system" && m.ref === ref)
}

const refusalOf = (peer: Peer, channel: string): ServerMessage | undefined =>
  peer.frames.find((m) => m.type === "system" && m.status === "error" && m.channel === channel)

const broadcasts = (peer: Peer): ServerMessage[] => peer.frames.filter((m) => m.type === "broadcast")

describe("joining a topic's channel", () => {
  it("is refused when topics.allowed is false for the caller", async () => {
    const { open, db } = await harness()
    const outsider = await open(userToken(OTHER))

    await join(outsider, CHANNEL)

    expect(refusalOf(outsider, CHANNEL)).toMatchObject({ code: "join_denied" })
    expect(db.topicCalls).toEqual([{ topic: "order_events", operation: "subscribe", role: "authenticated" }])
  })

  it("is accepted when topics.allowed is true for the caller", async () => {
    const { open } = await harness()
    const worker = await open(userToken(WORKER))

    const answer = await join(worker, CHANNEL)

    expect(answer).toMatchObject({ type: "system", status: "ok" })
    expect(refusalOf(worker, CHANNEL)).toBeUndefined()
  })

  it("asks as the caller, so the anon key is judged as anon", async () => {
    const { open, db } = await harness()
    const anon = await open(anonKey())
    await join(anon, CHANNEL)
    expect(refusalOf(anon, CHANNEL)).toMatchObject({ code: "join_denied" })
    expect(db.topicCalls[0]?.role).toBe("anon")
  })

  it("admits the service role without asking", async () => {
    const { open, db } = await harness()
    const service = await open(serviceToken())
    expect(await join(service, CHANNEL)).toMatchObject({ status: "ok" })
    expect(db.topicCalls).toEqual([])
  })

  it("is refused for a name no topic can have", async () => {
    const { open, db } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, "supatype:topic:Order Events")
    await join(worker, "supatype:topic:")
    expect(refusalOf(worker, "supatype:topic:Order Events")).toMatchObject({ code: "refused" })
    expect(refusalOf(worker, "supatype:topic:")).toMatchObject({ code: "refused" })
    expect(db.topicCalls).toEqual([])
  })

  it("is refused, not admitted, when the database cannot answer", async () => {
    const { open, db } = await harness()
    db.fault = new Error("connection reset")
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    expect(refusalOf(worker, CHANNEL)).toMatchObject({ code: "unavailable" })
  })

  it("is refused when the topics functions do not exist", async () => {
    const { open, db } = await harness()
    db.noTopicFunctions = true
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    expect(refusalOf(worker, CHANNEL)).toMatchObject({ code: "join_denied" })
  })
})

describe("a stamped notification", () => {
  it("broadcasts stamped on the topic's channel to the clients that joined it", async () => {
    const { open, stamps } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)

    stamps.emit("topics.order_events_q")
    await worker.next((m) => m.type === "broadcast")

    expect(broadcasts(worker)).toEqual([
      { type: "broadcast", channel: CHANNEL, event: "stamped", payload: { type: "stamped" } },
    ])
  })

  it("reaches no client that was refused", async () => {
    const { open, stamps } = await harness()
    const worker = await open(userToken(WORKER))
    const outsider = await open(userToken(OTHER))
    await join(worker, CHANNEL)
    await join(outsider, CHANNEL)

    stamps.emit("topics.order_events_q")
    await worker.next((m) => m.type === "broadcast")
    await settle(outsider)

    expect(broadcasts(outsider)).toEqual([])
  })

  it("reaches only the channel of the topic that was stamped", async () => {
    const { open, stamps, db } = await harness()
    db.topicRules.set("invoices", () => true)
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    await join(worker, "supatype:topic:invoices")

    stamps.emit("topics.invoices_q")
    await worker.next((m) => m.type === "broadcast")

    expect(broadcasts(worker).map((m) => m.type === "broadcast" && m.channel)).toEqual(["supatype:topic:invoices"])
  })

  // pg_topics names the queue table, `topics.<name>_q`; the channel carries the topic name.
  it("ignores a notification for another schema or a malformed payload", async () => {
    const { open, stamps } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)

    stamps.emit("public.order_events")
    stamps.emit("topics.")
    stamps.emit("topics.order_events")
    stamps.emit("topics._q")
    stamps.emit("topics.order_events; DROP TABLE x")
    stamps.emit("")
    await settle(worker)

    expect(broadcasts(worker)).toEqual([])
  })
})

describe("the reserved prefix", () => {
  it("lets no client send on it", async () => {
    const { open } = await harness()
    const worker = await open(userToken(WORKER))
    const peer = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    await join(peer, CHANNEL)

    worker.send({ type: "broadcast", channel: CHANNEL, event: "stamped", payload: { type: "stamped" } })
    await worker.next((m) => m.type === "system" && m.status === "error" && m.code === "send_denied")
    await settle(peer)

    expect(broadcasts(peer)).toEqual([])
  })

  it("lets the service role send no more than anyone else", async () => {
    const { open } = await harness()
    const service = await open(serviceToken())
    const worker = await open(userToken(WORKER))
    await join(service, CHANNEL)
    await join(worker, CHANNEL)

    service.send({ type: "broadcast", channel: CHANNEL, event: "stamped", payload: { type: "stamped" } })
    await settle(worker)

    expect(broadcasts(worker)).toEqual([])
  })

  it("lets no client announce presence on it", async () => {
    const { open } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    worker.send({ type: "presence_track", channel: CHANNEL, payload: { here: true } })
    await worker.next((m) => m.type === "system" && m.status === "error" && m.code === "track_denied")
  })
})

describe("the access check is repeated", () => {
  it("withdraws the channel when the rule stops admitting the caller", async () => {
    const { open, db } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)

    db.topicRules.set("order_events", () => false)
    worker.send({ type: "auth", token: userToken(WORKER) })
    await worker.next((m) => m.type === "system" && m.status === "error" && m.code === "withdrawn")
  })
})

describe("the stamp source's life", () => {
  it("starts with the server and stops with it", async () => {
    const { server, stamps } = await harness()
    expect(stamps.started).toBe(1)
    await server.stop()
    running.splice(0)
    expect(stamps.stopped).toBe(1)
  })
})
