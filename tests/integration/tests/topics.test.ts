/**
 * Topics, end to end: the Topic in schema/topics.ts, pushed by the CLI, published and consumed
 * through @supatype/client over the running stack, with the realtime nudge.
 *
 * The gate in Phase-31 section 0.7: order per key, delivery across a Postgres restart, refusal for
 * a caller the rules do not admit, and the shape check.
 */

import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { before, describe, test } from "node:test"
import { createClient } from "@supatype/client"
import { ANON_KEY, BASE_URL, SERVICE_ROLE_KEY, adminClient, requireKeys, signUpTestUser, sleep } from "./realtime-helpers.js"

type OrderEvent = { orderId: string; status: "placed" | "paid" | "shipped"; seq: number }
type Client = ReturnType<typeof createClient>

const PASSWORD = "integration-test-password-12"
const PERMISSION = /42501|permission/i

/** A signed-in user whose token carries `role` in its app metadata. */
async function userWithRole(label: string, role: string | undefined): Promise<Client> {
  const user = await signUpTestUser(label)
  if (role !== undefined) {
    const res = await fetch(`${BASE_URL}/auth/v1/admin/users/${user.userId}`, {
      method: "PUT",
      headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ app_metadata: { role } }),
    })
    assert.ok(res.ok, `setting role ${role} failed: ${res.status} ${await res.text()}`)
  }
  const client = createClient({ url: BASE_URL, anonKey: ANON_KEY })
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: PASSWORD })
  assert.ifError(error)
  return client
}

function orders(client: Client) {
  const handle = client.topics.integrationOrders
  assert.ok(handle, "client.topics.integrationOrders is missing")
  return handle
}

/**
 * The same handle with the generated types taken off, to send what the types would refuse: an
 * undeclared group or a badly shaped event. Method parameters are bivariant, so no cast is needed.
 */
type Untyped = {
  publish(event: unknown): Promise<{ error: { code?: string | undefined; message: string } | null }>
  consume(options: { group: string }): AsyncIterable<{ events: unknown[] }>
}
const untyped = (client: Client): Untyped => orders(client)

function isOrderEvent(value: unknown): value is OrderEvent {
  return typeof value === "object" && value !== null && "orderId" in value && "seq" in value
}

async function publish(client: Client, event: OrderEvent): Promise<void> {
  const { error } = await orders(client).publish(event)
  assert.ifError(error)
}

async function publishSeries(client: Client, orderId: string, total: number): Promise<void> {
  const statuses = ["placed", "paid", "shipped"] as const
  for (let seq = 1; seq <= total; seq++) await publish(client, { orderId, status: statuses[(seq - 1) % 3]!, seq })
}

/**
 * Reads as `group`, committing each batch, until `stop` says so or nothing arrives for `quietMs`.
 * At most `batchSize` events per batch, so a caller can stop on an exact count.
 */
async function read(
  client: Client,
  group: string,
  opts: { quietMs: number; batchSize?: number; stop?: (seen: OrderEvent[]) => boolean },
): Promise<OrderEvent[]> {
  const seen: OrderEvent[] = []
  const quiet = new AbortController()
  let timer = setTimeout(() => quiet.abort(), opts.quietMs)
  try {
    for await (const batch of orders(client).consume({ group, signal: quiet.signal, ...(opts.batchSize !== undefined && { batchSize: opts.batchSize }) })) {
      seen.push(...batch.events.filter(isOrderEvent))
      await batch.commit()
      if (opts.stop?.(seen) === true) break
      clearTimeout(timer)
      timer = setTimeout(() => quiet.abort(), opts.quietMs)
    }
  } finally {
    clearTimeout(timer)
  }
  return seen
}

const of = (orderId: string) => (events: OrderEvent[]) => events.filter((e) => e.orderId === orderId)

function restartDatabase(): void {
  const project = process.env["E2E_COMPOSE_PROJECT"]
  assert.ok(project, "E2E_COMPOSE_PROJECT is required to restart the database")
  execFileSync("docker", ["compose", "-p", project, "restart", "db"], { stdio: "inherit" })
}

async function waitForTopics(client: Client, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { error } = await orders(client).publish({ orderId: randomUUID(), status: "placed", seq: 0 }).catch((e: unknown) => ({ error: e }))
    if (error === null) return
    await sleep(1_000)
  }
  assert.fail("topics did not answer after the database restart")
}

describe("topics (Phase 31 slice 1)", () => {
  let publisher: Client
  let worker: Client
  let outsider: Client

  before(async () => {
    requireKeys()
    publisher = await userWithRole("topic-api", "api")
    worker = await userWithRole("topic-worker", "worker")
    outsider = await userWithRole("topic-outsider", undefined)
  })

  test("events for one key arrive in publish order", async () => {
    const orderId = randomUUID()
    await publishSeries(publisher, orderId, 3)
    const mine = of(orderId)(await read(worker, "fulfilment", { quietMs: 3_000, stop: (s) => of(orderId)(s).length >= 3 }))
    assert.deepEqual(mine.map((e) => e.status), ["placed", "paid", "shipped"])
  })

  test("a second group reads the whole history on its own", async () => {
    const orderId = randomUUID()
    await publishSeries(publisher, orderId, 3)
    await read(worker, "fulfilment", { quietMs: 3_000, stop: (s) => of(orderId)(s).length >= 3 })
    const fromEmail = of(orderId)(await read(worker, "email", { quietMs: 3_000, stop: (s) => of(orderId)(s).length >= 3 }))
    assert.equal(fromEmail.length, 3)
  })

  test("a caller without the subscribe rule gets a permission error and no events", async () => {
    const events: unknown[] = []
    await assert.rejects(async () => {
      for await (const batch of orders(outsider).consume({ group: "fulfilment" })) events.push(...batch.events)
    }, PERMISSION)
    assert.equal(events.length, 0)
  })

  test("an undeclared group is refused", async () => {
    await assert.rejects(async () => {
      for await (const _batch of untyped(worker).consume({ group: "sneaky" })) break
    }, PERMISSION)
  })

  test("a caller without the publish rule cannot publish", async () => {
    const { error } = await orders(worker).publish({ orderId: randomUUID(), status: "placed", seq: 1 })
    assert.ok(error, "publish by a worker was accepted")
    assert.match(`${error.code ?? ""} ${error.message}`, PERMISSION)
  })

  test("a badly shaped event is refused and nothing is written", async () => {
    const orderId = randomUUID()
    const { error } = await untyped(publisher).publish({ orderId, status: "lost", seq: 1 })
    assert.ok(error, "a badly shaped event was accepted")
    const seen = of(orderId)(await read(adminClient(), "email", { quietMs: 3_000 }))
    assert.equal(seen.length, 0)
  })

  test("a new event wakes a waiting consumer before a poll would", async () => {
    await read(worker, "nudge", { quietMs: 2_000 })
    const orderId = randomUUID()
    const stop = new AbortController()
    let arrived = Number.NaN
    const reader = (async () => {
      for await (const batch of orders(worker).consume({ group: "nudge", signal: stop.signal })) {
        await batch.commit()
        if (of(orderId)(batch.events.filter(isOrderEvent)).length > 0) {
          arrived = Date.now()
          break
        }
      }
    })()
    await sleep(10_000)
    const sent = Date.now()
    await publish(publisher, { orderId, status: "placed", seq: 1 })
    const guard = setTimeout(() => stop.abort(), 20_000)
    await reader
    clearTimeout(guard)
    assert.ok(!Number.isNaN(arrived), "the event never reached the waiting consumer within 20s")
    const latency = arrived - sent
    assert.ok(latency < 4_000, `the event took ${latency}ms; polling alone would next read about 5000ms after the publish`)
  })

  test("delivery survives a database restart", async () => {
    await read(worker, "restart", { quietMs: 2_000 })
    const orderId = randomUUID()
    await publishSeries(publisher, orderId, 100)
    const first = of(orderId)(await read(worker, "restart", { quietMs: 5_000, batchSize: 10, stop: (s) => of(orderId)(s).length >= 40 }))
    assert.deepEqual(first.map((e) => e.seq), Array.from({ length: 40 }, (_, i) => i + 1))

    restartDatabase()
    await waitForTopics(publisher)

    const rest = of(orderId)(await read(worker, "restart", { quietMs: 5_000, stop: (s) => of(orderId)(s).length >= 60 }))
    assert.deepEqual(rest.map((e) => e.seq), Array.from({ length: 60 }, (_, i) => i + 41))
  })
})
