import { afterEach, describe, expect, it } from "vitest"
import { RealtimeServer } from "../src/server.js"
import { channelOfStamp } from "../src/topic-nudge.js"
import type { WalChange } from "../src/types.js"
import { ANY_PORT, anonKey, connect, serviceToken, settle, testEnv, userToken, type Peer } from "./fixtures/socket.js"
import { FakeChannelDb } from "./fixtures/fake-channel-db.js"
import { broadcasts, FakeStamps, join, refusalOf } from "./fixtures/stamps.js"

/**
 * Queue wake-ups: the reserved channel `supatype:queue:<name>`, who may join it, and what the
 * service sends on it when the database says the queue was stamped. The topic half of the same
 * machinery is in topic-nudge.test.ts.
 */

const WORKER = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const CHANNEL = "supatype:queue:send_welcome"
const TOPIC_CHANNEL = "supatype:topic:send_welcome"

/** `expect.stringContaining` is typed any; this hands it on as unknown. */
const containing = (text: string): unknown => expect.stringContaining(text)

const running: Array<{ server: RealtimeServer; peers: Peer[] }> = []

interface Harness {
  server: RealtimeServer
  db: FakeChannelDb
  stamps: FakeStamps
  open: (token?: string) => Promise<Peer>
}

/** The queue, and a topic of the same name, are both open to the worker and to nobody else. */
async function harness(): Promise<Harness> {
  const db = new FakeChannelDb()
  db.queueRules.set("send_welcome", (claims) => claims?.sub === WORKER)
  db.topicRules.set("send_welcome", (claims) => claims?.sub === WORKER)
  const stamps = new FakeStamps()
  const server = new RealtimeServer(testEnv(ANY_PORT), { channelDb: db, topicStamps: stamps })
  await server.start()
  const peers: Peer[] = []
  running.push({ server, peers })
  const open = async (token?: string): Promise<Peer> => {
    const peer = await connect(server.port, token)
    peers.push(peer)
    return peer
  }
  return { server, db, stamps, open }
}

afterEach(async () => {
  for (const { server, peers } of running.splice(0)) {
    for (const peer of peers) peer.close()
    await server.stop()
  }
})

const heard = (peer: Peer): unknown[] => broadcasts(peer).map((m) => m.type === "broadcast" && m.channel)

describe("the channel a stamp wakes", () => {
  it.each([
    ["queues.send_welcome_q", CHANNEL],
    ["topics.send_welcome_q", TOPIC_CHANNEL],
    ["queues.send_welcome", null],
    ["queues._q", null],
    ["public.send_welcome_q", null],
    ["queues.Send Welcome_q", null],
  ])("maps %s to %s", (payload, channel) => {
    expect(channelOfStamp(payload)).toBe(channel)
  })
})

describe("joining a queue's channel", () => {
  it("is refused when queues.allowed says the caller may not receive", async () => {
    const { open, db } = await harness()
    const outsider = await open(userToken(OTHER))

    await join(outsider, CHANNEL)

    expect(refusalOf(outsider, CHANNEL)).toMatchObject({ code: "join_denied" })
    expect(refusalOf(outsider, CHANNEL)).toMatchObject({ message: containing("receive rule of that queue") })
    expect(db.queueCalls).toEqual([{ queue: "send_welcome", operation: "receive", role: "authenticated" }])
    expect(db.topicCalls).toEqual([])
    expect(db.accessCalls).toEqual([])
  })

  it("is accepted when the caller may receive, and asked as anon for the anon key", async () => {
    const { open, db } = await harness()
    expect(await join(await open(userToken(WORKER)), CHANNEL)).toMatchObject({ status: "ok" })
    const anon = await open(anonKey())
    await join(anon, CHANNEL)
    expect(refusalOf(anon, CHANNEL)).toMatchObject({ code: "join_denied" })
    expect(db.queueCalls[1]?.role).toBe("anon")
  })

  it("admits the service role without asking", async () => {
    const { open, db } = await harness()
    expect(await join(await open(serviceToken()), CHANNEL)).toMatchObject({ status: "ok" })
    expect(db.queueCalls).toEqual([])
  })

  it("is refused for a name no queue can have", async () => {
    const { open, db } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, "supatype:queue:Send Welcome")
    await join(worker, "supatype:queue:")
    expect(refusalOf(worker, "supatype:queue:Send Welcome")).toMatchObject({ code: "refused" })
    expect(refusalOf(worker, "supatype:queue:")).toMatchObject({ code: "refused" })
    expect(db.queueCalls).toEqual([])
  })

  it("is refused, not admitted, when the database cannot answer", async () => {
    const { open, db } = await harness()
    db.fault = new Error("connection reset")
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    expect(refusalOf(worker, CHANNEL)).toMatchObject({ code: "unavailable" })
  })

  it("is refused on a database with topics and no queues, where topics still join", async () => {
    const { open, db } = await harness()
    db.noQueueFunctions = true
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    expect(refusalOf(worker, CHANNEL)).toMatchObject({ code: "join_denied" })
    expect(await join(worker, TOPIC_CHANNEL)).toMatchObject({ status: "ok" })
  })

  it("is accepted on a database with queues and no topics", async () => {
    const { open, db } = await harness()
    db.noTopicFunctions = true
    const worker = await open(userToken(WORKER))
    expect(await join(worker, CHANNEL)).toMatchObject({ status: "ok" })
    await join(worker, TOPIC_CHANNEL)
    expect(refusalOf(worker, TOPIC_CHANNEL)).toMatchObject({ code: "join_denied" })
  })
})

describe("a stamped queue", () => {
  it("wakes only the channel of that queue, not a topic of the same name", async () => {
    const { open, stamps, db } = await harness()
    db.queueRules.set("invoices", () => true)
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    await join(worker, TOPIC_CHANNEL)
    await join(worker, "supatype:queue:invoices")

    stamps.emit("queues.send_welcome_q")
    await worker.next((m) => m.type === "broadcast")
    await settle(worker)

    expect(heard(worker)).toEqual([CHANNEL])
  })

  it("lets no client, and no function in the database, send or track on its channel", async () => {
    const { open, server } = await harness()
    const service = await open(serviceToken())
    const worker = await open(userToken(WORKER))
    await join(service, CHANNEL)
    await join(worker, CHANNEL)

    service.send({ type: "broadcast", channel: CHANNEL, event: "stamped", payload: {} })
    await service.next((m) => m.type === "system" && m.status === "error" && m.code === "send_denied")
    worker.send({ type: "presence_track", channel: CHANNEL, payload: { here: true } })
    await worker.next((m) => m.type === "system" && m.status === "error" && m.code === "track_denied")
    const outbox: WalChange = {
      schema: "_supatype",
      table: "realtime_outbox",
      event: "INSERT",
      newRecord: { id: "1", topic: CHANNEL, event: "stamped", payload: {}, sender: WORKER },
      oldRecord: null,
      exactColumns: {},
      columnTypes: {},
      commitTimestamp: "2026-12-27T10:00:00Z",
    }
    await server.dispatchChange(outbox)
    await settle(worker)

    expect(heard(worker)).toEqual([])
  })
})

describe("the access check is repeated", () => {
  it("withdraws the queue channel alone when its rule stops admitting the caller", async () => {
    const { open, db } = await harness()
    const worker = await open(userToken(WORKER))
    await join(worker, CHANNEL)
    await join(worker, TOPIC_CHANNEL)

    db.queueRules.set("send_welcome", () => false)
    worker.send({ type: "auth", token: userToken(WORKER) })
    await worker.next((m) => m.type === "system" && m.status === "error" && m.code === "withdrawn")
    await settle(worker)

    expect(refusalOf(worker, CHANNEL)).toMatchObject({ code: "withdrawn" })
    expect(refusalOf(worker, TOPIC_CHANNEL)).toBeUndefined()
  })
})
