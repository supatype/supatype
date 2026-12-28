import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PostgrestError, SupatypeError, TopicGroupBusyError, TopicPermissionError } from "../src/errors.js"
import { nextPollDelay, nudgeSource, POLL_MAX_MS, POLL_MIN_MS, type NudgeHandle, type NudgeSource, type SchemaRpc } from "../src/consume-loop.js"
import { createTopics, type TopicBatch } from "../src/topics.js"
import { simulateServerMessage } from "./helpers/mock-websocket.js"
import { createSocketSwapHarness, type SocketSwapHarness } from "./helpers/socket-swap.js"

const LEASE = "0b0c1c1e-6d3a-4a52-9d6b-2f3f6b7d1a10"

interface Call {
  fn: string
  params: Record<string, unknown>
  schema: string | undefined
}

type Answer = { data: unknown; error: SupatypeError | null }

/** A scripted server: each function answers from a queue, and every call is recorded. */
class FakeServer {
  readonly calls: Call[] = []
  readonly reads: Answer[] = []
  claim: Answer = { data: LEASE, error: null }
  hold: Answer = { data: null, error: null }

  readonly rpc: SchemaRpc = async (fn, params, options) => {
    this.calls.push({ fn, params, schema: options?.schema })
    if (fn === "claim") return this.claim
    if (fn === "hold") return this.hold
    if (fn === "read") return this.reads.shift() ?? { data: [], error: null }
    return { data: null, error: null }
  }

  called(fn: string): Call[] {
    return this.calls.filter((c) => c.fn === fn)
  }
}

/** A nudge source the test drives by hand. */
class FakeNudges implements NudgeSource {
  healthy = true
  channels: string[] = []
  stopped = 0
  private listener: (() => void) | null = null

  watch(channel: string, onNudge: () => void): NudgeHandle {
    this.channels.push(channel)
    this.listener = onNudge
    return { healthy: () => this.healthy, stop: () => void this.stopped++ }
  }

  fire(): void {
    this.listener?.()
  }
}

const row = (band: number, offset: number, event: unknown): Record<string, unknown> => ({
  band,
  log_offset: offset,
  key: null,
  event,
  published_at: "2026-12-20T10:00:00Z",
})

const answer = (rows: unknown[]): Answer => ({ data: rows, error: null })

const fail = (code: string, message: string): Answer => ({ data: null, error: new PostgrestError(message, code, 400) })

function setup(): { server: FakeServer; nudges: FakeNudges; topic: ReturnType<typeof createTopics>["order_events"] } {
  const server = new FakeServer()
  const nudges = new FakeNudges()
  const topics = createTopics({ rpc: server.rpc, nudges })
  const topic = topics["order_events"]
  if (topic === undefined) throw new Error("no topic handle")
  return { server, nudges, topic }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("publish", () => {
  it("calls the topics.publish function with the snake name and the event", async () => {
    const { server, topic } = setup()
    const result = await topic.publish({ orderId: "o-1", status: "placed" })

    expect(result.error).toBeNull()
    expect(server.calls).toEqual([
      { fn: "publish", params: { topic: "order_events", event: { orderId: "o-1", status: "placed" } }, schema: "topics" },
    ])
  })

  it("reads a camelCase property as the snake topic", async () => {
    const server = new FakeServer()
    const topics = createTopics({ rpc: server.rpc, nudges: new FakeNudges() })
    await topics["orderEvents"]?.publish({})
    expect(server.calls[0]?.params["topic"]).toBe("order_events")
  })

  it("returns a refusal as a permission error", async () => {
    const topics = createTopics({ rpc: async () => fail("42501", "permission denied"), nudges: new FakeNudges() })
    const result = await topics["order_events"]?.publish({})
    expect(result?.error).toBeInstanceOf(TopicPermissionError)
  })
})

/** Take the first batch and leave the loop. */
async function firstBatch(topic: ReturnType<typeof setup>["topic"]): Promise<TopicBatch<unknown>> {
  for await (const batch of topic.consume({ group: "fulfilment" })) return batch
  throw new Error("the consumer ended without a batch")
}

/** A consumer left running, which a test ends through its signal because a waiting loop cannot be returned. */
function running(topic: ReturnType<typeof setup>["topic"]): {
  consumer: AsyncGenerator<TopicBatch<unknown>, void, void>
  next: Promise<IteratorResult<TopicBatch<unknown>, void>>
  stop: () => Promise<void>
} {
  const controller = new AbortController()
  const consumer = topic.consume({ group: "fulfilment", signal: controller.signal })
  const next = consumer.next()
  return {
    consumer,
    next,
    stop: async () => {
      controller.abort()
      await next
      await consumer.return()
    },
  }
}

describe("consume", () => {
  it("yields events in the order the server returned them, band by band", async () => {
    const { server, topic } = setup()
    server.reads.push(answer([row(0, 5, "a"), row(0, 6, "b"), row(1, 2, "c"), row(0, 7, "d")]))

    const batch = await firstBatch(topic)

    expect(batch.events).toEqual(["a", "b", "c", "d"])
  })

  it("claims, reads as the lease holder, and sends the batch size", async () => {
    const { server, topic } = setup()
    server.reads.push(answer([row(0, 0, "a")]))
    for await (const _ of topic.consume({ group: "fulfilment", batchSize: 25 })) break

    expect(server.called("claim")[0]?.params).toEqual({ topic: "order_events", group_name: "fulfilment" })
    expect(server.called("read")[0]?.params).toEqual({
      topic: "order_events",
      group_name: "fulfilment",
      lease: LEASE,
      max_events: 25,
    })
  })

  it("commits only when commit() is called, to the next offset of each band", async () => {
    const { server, topic } = setup()
    server.reads.push(answer([row(0, 5, "a"), row(0, 6, "b"), row(1, 2, "c")]))

    const batch = await firstBatch(topic)
    expect(server.called("commit")).toEqual([])

    await batch.commit()
    // firstBatch left the loop, which released the lease, but commit() was asked for after: it still sends.
    expect(server.called("commit")[0]?.params).toEqual({
      topic: "order_events",
      group_name: "fulfilment",
      lease: LEASE,
      positions: { "0": 7, "1": 3 },
    })
  })

  it("never commits a batch the caller did not commit", async () => {
    const { server, topic } = setup()
    server.reads.push(answer([row(0, 0, "a")]))
    for await (const _ of topic.consume({ group: "fulfilment" })) break
    expect(server.called("commit")).toEqual([])
  })

  it("releases the lease when the caller breaks", async () => {
    const { server, nudges, topic } = setup()
    server.reads.push(answer([row(0, 0, "a")]))
    for await (const _ of topic.consume({ group: "fulfilment" })) break

    expect(server.called("release")[0]?.params).toEqual({ topic: "order_events", group_name: "fulfilment", lease: LEASE })
    expect(nudges.stopped).toBe(1)
  })

  it("releases the lease when the caller throws", async () => {
    const { server, topic } = setup()
    server.reads.push(answer([row(0, 0, "a")]))
    await expect(
      (async () => {
        for await (const _ of topic.consume({ group: "fulfilment" })) throw new Error("handler failed")
      })(),
    ).rejects.toThrow("handler failed")
    expect(server.called("release")).toHaveLength(1)
  })

  it("surfaces 42501 on claim as a permission error, with no read and no events", async () => {
    const { server, topic } = setup()
    server.claim = fail("42501", "permission denied for topic order_events")
    const seen: unknown[] = []

    await expect(
      (async () => {
        for await (const batch of topic.consume({ group: "fulfilment" })) seen.push(batch)
      })(),
    ).rejects.toBeInstanceOf(TopicPermissionError)

    expect(seen).toEqual([])
    expect(server.called("read")).toEqual([])
    expect(server.called("release")).toEqual([])
  })

  it("surfaces PT409 as a group busy error, distinct from a permission error", async () => {
    const { server, topic } = setup()
    server.claim = fail("PT409", "group busy")

    const error = await (async () => {
      for await (const _ of topic.consume({ group: "fulfilment" })) return null
      return null
    })().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TopicGroupBusyError)
    expect(error).not.toBeInstanceOf(TopicPermissionError)
  })

  it("surfaces a refused read and still releases", async () => {
    const { server, topic } = setup()
    server.reads.push(fail("42501", "lease expired"))
    await expect(firstBatch(topic)).rejects.toBeInstanceOf(TopicPermissionError)
    expect(server.called("release")).toHaveLength(1)
  })

  it("renews the lease it holds while it waits, without claiming again", async () => {
    const { server, topic } = setup()
    const { stop } = running(topic)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(server.called("claim")).toHaveLength(1)
    expect(server.called("hold").map((c) => c.params)).toEqual([
      { topic: "order_events", group_name: "fulfilment", lease: LEASE },
      { topic: "order_events", group_name: "fulfilment", lease: LEASE },
    ])
    await stop()
  })

  it("reads and commits with the claimed lease after a renewal", async () => {
    const { server, topic } = setup()
    const { next, stop } = running(topic)
    await vi.advanceTimersByTimeAsync(10_500)
    // A second claim would take a new lease, which a read already in flight does not carry.
    server.claim = { data: "9f9e9d9c-0000-4000-8000-000000000000", error: null }
    server.reads.push(answer([row(0, 0, "after renewal")]))
    await vi.advanceTimersByTimeAsync(30_000)
    const result = await next
    await result.value?.commit()

    expect(result.value?.events).toEqual(["after renewal"])
    expect(server.called("read").every((c) => c.params["lease"] === LEASE)).toBe(true)
    expect(server.called("commit")[0]?.params["lease"]).toBe(LEASE)
    await stop()
  })

  it("ends with the renewal's error once the lease is lost", async () => {
    const { server, topic } = setup()
    server.hold = fail("PT409", "the lease on group fulfilment of topic order_events is not held")
    const { next } = running(topic)
    const settled = next.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(10_500)

    expect(await settled).toBeInstanceOf(TopicGroupBusyError)
    expect(server.called("release")).toHaveLength(1)
  })

  it("stops waiting when its signal aborts, and releases", async () => {
    const { server, topic } = setup()
    const controller = new AbortController()
    const done = (async () => {
      for await (const _ of topic.consume({ group: "fulfilment", signal: controller.signal })) return "batch"
      return "ended"
    })()
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await expect(done).resolves.toBe("ended")
    expect(server.called("release")).toHaveLength(1)
  })
})

describe("waiting for the next event", () => {
  it("joins the reserved nudge channel for the topic", async () => {
    const { nudges, topic } = setup()
    const { stop } = running(topic)
    await vi.advanceTimersByTimeAsync(10)
    expect(nudges.channels).toEqual(["supatype:topic:order_events"])
    await stop()
  })

  it("wakes on a nudge without waiting for the poll timer", async () => {
    const { server, nudges, topic } = setup()
    const { consumer, next } = running(topic)
    await vi.advanceTimersByTimeAsync(50)
    expect(server.called("read")).toHaveLength(1)

    server.reads.push(answer([row(0, 0, "fresh")]))
    nudges.fire()
    // No timer is advanced: only the nudge can have woken it.
    const result = await next

    expect(result.done).toBe(false)
    expect(result.value?.events).toEqual(["fresh"])
    expect(server.called("read")).toHaveLength(2)
    await consumer.return()
  })

  it("polls with a doubling backoff when the socket is down", async () => {
    const { server, nudges, topic } = setup()
    nudges.healthy = false
    const { stop } = running(topic)
    await vi.advanceTimersByTimeAsync(10)
    expect(server.called("read")).toHaveLength(1)

    // Reads fall at 0, 1s, 3s, 7s: each wait is double the last.
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS - 100)
    expect(server.called("read")).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(server.called("read")).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(2 * POLL_MIN_MS - 400)
    expect(server.called("read")).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(server.called("read")).toHaveLength(3)
    await stop()
  })

  it("starts the backoff again after events arrive", async () => {
    const { server, nudges, topic } = setup()
    nudges.healthy = false
    const { consumer, next } = running(topic)
    // Reads at 0 and 1s are empty, so the next wait is 2s, and the read at 3s finds an event.
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS + 10)
    server.reads.push(answer([row(0, 0, "a")]))
    await vi.advanceTimersByTimeAsync(2 * POLL_MIN_MS)
    expect((await next).done).toBe(false)
    expect(server.called("read")).toHaveLength(3)

    // The loop starts again from one second, not from the four it would have reached.
    const after = consumer.next()
    await vi.advanceTimersByTimeAsync(10)
    expect(server.called("read")).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS + 10)
    expect(server.called("read")).toHaveLength(5)
    server.reads.push(answer([row(0, 1, "b")]))
    await vi.advanceTimersByTimeAsync(2 * POLL_MIN_MS)
    expect((await after).done).toBe(false)
    await consumer.return()
  })
})

describe("nextPollDelay", () => {
  it("doubles from one second and stops at thirty", () => {
    const delays = [POLL_MIN_MS]
    for (let i = 0; i < 7; i++) delays.push(nextPollDelay(delays[delays.length - 1] ?? POLL_MIN_MS))
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
    expect(POLL_MAX_MS).toBe(30_000)
  })
})

describe("the realtime nudge source", () => {
  let harness: SocketSwapHarness

  beforeEach(() => {
    vi.useRealTimers()
    harness = createSocketSwapHarness()
  })

  afterEach(() => harness.restore())

  it("calls back on a stamped broadcast on the topic's channel, and only that one", async () => {
    let nudges = 0
    const handle = nudgeSource(harness.realtime).watch("supatype:topic:order_events", () => void nudges++)
    await harness.settle()
    harness.ackJoins()
    expect(handle.healthy()).toBe(true)
    nudges = 0

    simulateServerMessage(harness.socket(), { type: "broadcast", channel: "supatype:topic:other", event: "stamped", payload: { type: "stamped" } })
    expect(nudges).toBe(0)
    simulateServerMessage(harness.socket(), { type: "broadcast", channel: "supatype:topic:order_events", event: "stamped", payload: { type: "stamped" } })
    expect(nudges).toBe(1)
    handle.stop()
  })

  it("reports itself unhealthy when the join is refused", async () => {
    const handle = nudgeSource(harness.realtime).watch("supatype:topic:order_events", () => {})
    await harness.settle()
    harness.refuseJoin()
    expect(handle.healthy()).toBe(false)
    handle.stop()
  })
})

describe("a signal that had already aborted", () => {
  it("ends the loop without reading", async () => {
    const { server, topic } = setup()
    const controller = new AbortController()
    controller.abort()
    let done = false
    void (async () => {
      for await (const _ of topic.consume({ group: "fulfilment", signal: controller.signal })) return
      done = true
    })()
    await vi.advanceTimersByTimeAsync(100)

    expect(done).toBe(true)
    expect(server.called("read")).toEqual([])
  })
})
