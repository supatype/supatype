import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PostgrestError, type SupatypeError } from "../src/errors.js"
import { POLL_MIN_MS, type NudgeHandle, type NudgeSource, type SchemaRpc } from "../src/consume-loop.js"
import { QueuePermissionError } from "../src/queue-errors.js"
import {
  createQueues,
  type ConsumeQueueOptions,
  type QueueBatch,
  type QueueHandle,
  type QueueSettleFailure,
} from "../src/queues.js"

interface Call {
  fn: string
  params: Record<string, unknown>
  schema: string | undefined
}

type Answer = { data: unknown; error: SupatypeError | null }

/** `expect.any` is typed any; this hands it on as unknown. */
const anyString = (): unknown => expect.any(String)

const ok = (data: unknown): Answer => ({ data, error: null })
const fail = (code: string, message: string): Answer => ({ data: null, error: new PostgrestError(message, code, 400) })

/** A scripted server: `receive` and `settle` answer from a list each, and every call is recorded. */
class FakeServer {
  readonly calls: Call[] = []
  readonly receives: Answer[] = []
  readonly settles: Answer[] = []

  readonly rpc: SchemaRpc = async (fn, params, options) => {
    this.calls.push({ fn, params, schema: options?.schema })
    if (fn === "receive") return this.receives.shift() ?? ok([])
    if (fn === "settle") return this.settles.shift() ?? ok([])
    return ok(null)
  }

  called(fn: string): Call[] {
    return this.calls.filter((c) => c.fn === fn)
  }

  order(): string[] {
    return this.calls.map((c) => c.fn)
  }
}

/** Nudges the test fires by channel. */
class FakeNudges implements NudgeSource {
  healthy = true
  stopped = 0
  readonly listeners = new Map<string, () => void>()

  watch(channel: string, onNudge: () => void): NudgeHandle {
    this.listeners.set(channel, onNudge)
    return { healthy: () => this.healthy, stop: () => void this.stopped++ }
  }

  fire(channel: string): void {
    this.listeners.get(channel)?.()
  }
}

const row = (id: string, message: unknown = { n: id }): Record<string, unknown> => ({
  id,
  attempt: 1,
  message,
  sent_at: "2026-12-27T10:00:00Z",
  visible_at: "2026-12-27T10:00:30Z",
})

function setup(): { server: FakeServer; nudges: FakeNudges; queue: QueueHandle<unknown> } {
  const server = new FakeServer()
  const nudges = new FakeNudges()
  const queue = createQueues({ rpc: server.rpc, nudges })["sendWelcome"]
  if (queue === undefined) throw new Error("no queue handle")
  return { server, nudges, queue }
}

/** Take the first batch, let `use` mark it, and leave the loop. */
async function once(queue: QueueHandle<unknown>, use: (batch: QueueBatch<unknown>) => unknown = () => {}): Promise<void> {
  for await (const batch of queue.consume()) {
    await use(batch)
    break
  }
}

/** A consumer left waiting, which a test ends through its signal. */
function running(queue: QueueHandle<unknown>, options: ConsumeQueueOptions = {}): {
  next: Promise<IteratorResult<QueueBatch<unknown>, void>>
  consumer: AsyncGenerator<QueueBatch<unknown>, void, void>
  stop: () => Promise<void>
} {
  const controller = new AbortController()
  const consumer = queue.consume({ ...options, signal: controller.signal })
  const next = consumer.next()
  return {
    next,
    consumer,
    stop: async () => {
      controller.abort()
      await next
      await consumer.return()
    },
  }
}

const acksOf = (server: FakeServer): unknown[] => server.called("settle").map((c) => c.params["acks"])

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("send", () => {
  it("calls queues.send with the snake name and the message, and no delay key", async () => {
    const { server, queue } = setup()
    const result = await queue.send({ userId: "u-1" })

    expect(result.error).toBeNull()
    expect(server.calls).toEqual([{ fn: "send", params: { queue: "send_welcome", message: { userId: "u-1" } }, schema: "queues" }])
  })

  it("passes a delay as interval text", async () => {
    const { server, queue } = setup()
    await queue.send({}, { delay: "10 minutes" })
    expect(server.calls[0]?.params).toEqual({ queue: "send_welcome", message: {}, delay: "10 minutes" })
  })

  it("returns a refusal as a QueuePermissionError without throwing", async () => {
    const queue = createQueues({ rpc: async () => fail("42501", "permission denied"), nudges: new FakeNudges() })["q"]
    const result = await queue?.send({})
    expect(result?.error).toBeInstanceOf(QueuePermissionError)
    expect(result?.error?.code).toBe("42501")
  })
})

describe("receive", () => {
  it("yields messages in the client's shape", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("2:418", { a: 1 })]))
    let seen: unknown
    await once(queue, (batch) => (seen = batch.messages))
    expect(seen).toEqual([
      { id: "2:418", attempt: 1, message: { a: 1 }, sentAt: "2026-12-27T10:00:00Z", visibleAt: "2026-12-27T10:00:30Z" },
    ])
  })

  it("receives as one random member id for each consume() call, with the batch size", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]), ok([row("0:2")]))
    for await (const _ of queue.consume({ batchSize: 25 })) break
    for await (const _ of queue.consume()) break

    const [first, second] = server.called("receive")
    expect(first?.params).toEqual({ queue: "send_welcome", member: anyString(), max_messages: 25 })
    expect(second?.params).toEqual({ queue: "send_welcome", member: anyString() })
    expect(first?.params["member"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(second?.params["member"]).not.toBe(first?.params["member"])
  })

  it("surfaces 42501 as a QueuePermissionError", async () => {
    const { server, queue } = setup()
    server.receives.push(fail("42501", "permission denied for queue send_welcome"))
    await expect(once(queue)).rejects.toBeInstanceOf(QueuePermissionError)
  })

  it("refuses an answer that is not messages", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([{ id: 1 }]))
    await expect(once(queue)).rejects.toThrow("not messages")
  })
})

describe("marks", () => {
  it.each<[string, (batch: QueueBatch<unknown>, id: string) => void, Record<string, unknown>]>([
    ["ack", (b, id) => b.ack(pick(b, id)), { id: "0:1", kind: "ack" }],
    ["retry", (b, id) => b.retry(pick(b, id)), { id: "0:1", kind: "retry" }],
    ["retry after", (b, id) => b.retry(pick(b, id), { after: "1 minute" }), { id: "0:1", kind: "retry", after: "1 minute" }],
    ["dead", (b, id) => b.dead(pick(b, id), "bad address"), { id: "0:1", kind: "dead", reason: "bad address" }],
    ["dead without a reason", (b, id) => b.dead(pick(b, id)), { id: "0:1", kind: "dead" }],
    ["renew", (b, id) => b.renew(pick(b, id)), { id: "0:1", kind: "renew" }],
  ])("sends %s on flush", async (_name, mark, wire) => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    await once(queue, async (batch) => {
      mark(batch, "0:1")
      expect(server.called("settle")).toEqual([])
      await batch.flush()
    })
    const member = server.called("receive")[0]?.params["member"]
    expect(server.called("settle").map((c) => c.params)).toEqual([{ queue: "send_welcome", member, acks: [wire] }])
    expect(server.called("settle")[0]?.schema).toBe("queues")
  })

  it("keeps only the last mark on a message", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1"), row("0:2")]))
    await once(queue, async (batch) => {
      const [a, b] = batch.messages
      if (a === undefined || b === undefined) throw new Error("two messages expected")
      batch.retry(a, { after: "1 minute" })
      batch.ack(b)
      batch.ack(a)
      await batch.flush()
    })
    expect(acksOf(server)).toEqual([[{ id: "0:1", kind: "ack" }, { id: "0:2", kind: "ack" }]])
  })

  it("sends nothing when nothing is marked, and nothing twice", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    await once(queue, async (batch) => {
      await batch.flush()
      batch.ack(pick(batch, "0:1"))
      await Promise.all([batch.flush(), batch.flush()])
      await batch.flush()
    })
    expect(server.called("settle")).toHaveLength(1)
  })

  it("flushes unflushed marks before asking for the next batch", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]), ok([row("0:2")]))
    let batches = 0
    for await (const batch of queue.consume()) {
      if (++batches === 2) break
      batch.ack(pick(batch, "0:1"))
    }
    expect(server.order()).toEqual(["receive", "settle", "receive", "release"])
    expect(acksOf(server)).toEqual([[{ id: "0:1", kind: "ack" }]])
  })

  it("keeps the marks of a flush that failed, to send again", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    server.settles.push(fail("XX000", "the database is away"))
    await once(queue, async (batch) => {
      batch.ack(pick(batch, "0:1"))
      await expect(batch.flush()).rejects.toThrow("the database is away")
      await batch.flush()
    })
    expect(acksOf(server)).toEqual([[{ id: "0:1", kind: "ack" }], [{ id: "0:1", kind: "ack" }]])
  })

  it("throws a refused flush as a QueuePermissionError", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    server.settles.push(fail("42501", "permission denied"))
    await once(queue, async (batch) => {
      batch.ack(pick(batch, "0:1"))
      await expect(batch.flush()).rejects.toBeInstanceOf(QueuePermissionError)
    })
  })
})

describe("a mark that could not be applied", () => {
  const lapsed = { id: "0:1", error: "not held by this member" }

  it("is returned by flush() and reported to onUnapplied", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    server.settles.push(ok([lapsed]))
    const reported: QueueSettleFailure[] = []
    let returned: unknown
    for await (const batch of queue.consume({ onUnapplied: (f) => reported.push(f) })) {
      batch.ack(pick(batch, "0:1"))
      returned = await batch.flush()
      break
    }
    expect(returned).toEqual([lapsed])
    expect(reported).toEqual([lapsed])
  })

  it("is reported from an implicit flush, and the loop goes on", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]), ok([row("0:2")]))
    server.settles.push(ok([lapsed]))
    const reported: QueueSettleFailure[] = []
    const seen: string[] = []
    for await (const batch of queue.consume({ onUnapplied: (f) => reported.push(f) })) {
      seen.push(...batch.messages.map((m) => m.id))
      if (seen.length === 2) break
      batch.ack(pick(batch, "0:1"))
    }
    expect(seen).toEqual(["0:1", "0:2"])
    expect(reported).toEqual([lapsed])
  })
})

describe("leaving the loop", () => {
  const marked = async (server: FakeServer, leave: (queue: QueueHandle<unknown>) => Promise<unknown>, queue: QueueHandle<unknown>): Promise<void> => {
    server.receives.push(ok([row("0:1")]))
    await leave(queue)
    const member = server.called("receive")[0]?.params["member"]
    expect(server.order()).toEqual(["receive", "settle", "release"])
    expect(acksOf(server)).toEqual([[{ id: "0:1", kind: "ack" }]])
    expect(server.called("release")[0]?.params).toEqual({ queue: "send_welcome", member })
  }

  it("flushes and releases on break", async () => {
    const { server, nudges, queue } = setup()
    await marked(server, (q) => once(q, (b) => b.ack(pick(b, "0:1"))), queue)
    expect(nudges.stopped).toBe(1)
  })

  it("flushes and releases on a throw, and the throw reaches the caller", async () => {
    const { server, queue } = setup()
    await marked(
      server,
      (q) =>
        expect(
          once(q, (b) => {
            b.ack(pick(b, "0:1"))
            throw new Error("handler failed")
          }),
        ).rejects.toThrow("handler failed"),
      queue,
    )
  })

  it("flushes and releases when aborted while a batch is being handled", async () => {
    const { server, queue } = setup()
    const controller = new AbortController()
    await marked(
      server,
      async (q) => {
        for await (const batch of q.consume({ signal: controller.signal })) {
          batch.ack(pick(batch, "0:1"))
          controller.abort()
        }
      },
      queue,
    )
  })

  it("releases when aborted while waiting", async () => {
    const { server, queue } = setup()
    const { stop } = running(queue)
    await vi.advanceTimersByTimeAsync(100)
    await stop()
    expect(server.called("release")).toHaveLength(1)
  })

  it("receives nothing when the signal had already aborted", async () => {
    const { server, queue } = setup()
    const controller = new AbortController()
    controller.abort()
    for await (const _ of queue.consume({ signal: controller.signal })) throw new Error("no batch expected")
    expect(server.called("receive")).toEqual([])
  })

  it("releases even when the last flush fails", async () => {
    const { server, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    server.settles.push(fail("XX000", "away"))
    await once(queue, (b) => b.ack(pick(b, "0:1")))
    expect(server.called("release")).toHaveLength(1)
  })
})

describe("waiting for the next message", () => {
  it("polls with the backoff although the nudge channel is up and silent", async () => {
    const { server, queue } = setup()
    const { next, consumer } = running(queue)
    await vi.advanceTimersByTimeAsync(10)
    server.receives.push(ok([row("0:1")]))
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS)

    expect((await next).done).toBe(false)
    expect(server.called("receive")).toHaveLength(2)
    await consumer.return()
  })

  it("wakes on its own queue's nudge, and not on another's", async () => {
    const server = new FakeServer()
    const nudges = new FakeNudges()
    const queues = createQueues({ rpc: server.rpc, nudges })
    const first = queues["first"]
    const second = queues["second"]
    if (first === undefined || second === undefined) throw new Error("no queue handle")
    const a = running(first)
    const b = running(second)
    await vi.advanceTimersByTimeAsync(10)
    expect([...nudges.listeners.keys()]).toEqual(["supatype:queue:first", "supatype:queue:second"])

    nudges.fire("supatype:queue:second")
    await vi.advanceTimersByTimeAsync(0)

    const reads = (name: string): number => server.called("receive").filter((c) => c.params["queue"] === name).length
    expect([reads("first"), reads("second")]).toEqual([1, 2])
    await a.stop()
    await b.stop()
  })
})

function pick(batch: QueueBatch<unknown>, id: string): QueueBatch<unknown>["messages"][number] {
  const found = batch.messages.find((m) => m.id === id)
  if (found === undefined) throw new Error(`no message ${id}`)
  return found
}

describe("a nudge that arrives between reads", () => {
  it("is used up by the next read, not by the wait after it", async () => {
    const { server, nudges, queue } = setup()
    server.receives.push(ok([row("0:1")]))
    const { next, consumer, stop } = running(queue)
    await next
    nudges.fire("supatype:queue:send_welcome")
    const after = consumer.next()
    await vi.advanceTimersByTimeAsync(10)

    expect(server.called("receive")).toHaveLength(2)
    await stop()
    await after
  })
})
