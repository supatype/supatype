/**
 * Queues, end to end, on a self-hosted stack: `schema.ts` pushed by the CLI, driven through
 * @supatype/client with the generated types, plus the reads Studio's Queues pages make.
 * Phase-33 sections 3 and 4 are the contract. Run by scripts/queues-e2e.sh.
 */

import { strict as assert } from "node:assert"
import { randomUUID } from "node:crypto"
import { after, before, describe, test } from "node:test"
import {
  createClient,
  QueuePermissionError,
  type QueueBatch,
  type QueueHandle,
  type QueueMessage,
  type SupatypeClient,
} from "@supatype/client"
import { CONFIG_SQL, deadCountSql, deadSql, mapConfig, mapDead, mapDeadCount } from "../../../packages/studio/src/lib/queues.js"
import { fetchQueueStats, requeueDead, type QueueStats } from "../../../packages/studio/src/lib/queues-api.js"
import { fetchRuns } from "../../../packages/studio/src/lib/schedules-admin.js"
import { studioAuthHeaders } from "../../../packages/studio/src/lib/studio-auth-headers.js"

function env(name: string): string {
  const value = process.env[name]
  assert.ok(value, `${name} is required: run this through scripts/queues-e2e.sh`)
  return value
}

const BASE_URL = env("SUPATYPE_URL")
const ANON_KEY = env("SUPATYPE_ANON_KEY")
const SERVICE_ROLE_KEY = env("SUPATYPE_SERVICE_ROLE_KEY")
const PASSWORD = "queues-e2e-user-password-12"
const HANDLER_URL = `${BASE_URL}/functions/v1/queue-worker`

type Client = SupatypeClient
type Job = Parameters<Client["queues"]["jobs"]["send"]>[0]

const anon = createClient({ url: BASE_URL, anonKey: ANON_KEY })
const service = createClient({ url: BASE_URL, anonKey: ANON_KEY, serviceRoleKey: SERVICE_ROLE_KEY })
const clients: Client[] = [anon, service]

const started = Date.now()

/** A line of the transcript, stamped with the seconds since the run began. */
function say(step: string, text: string): void {
  console.log(`  [${step}] +${((Date.now() - started) / 1000).toFixed(1)}s ${text}`)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function until<T>(what: string, timeoutMs: number, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    assert.ok(Date.now() < deadline, `timed out after ${timeoutMs}ms waiting for ${what}`)
    await sleep(250)
  }
}

interface SignedIn {
  client: Client
  accessToken: string
}

/**
 * A new signed-in user whose token carries `role` in its app metadata. Created through the admin
 * API, already confirmed: a self-hosted project asks new sign-ups to confirm their email.
 */
async function userWithRole(role: string | undefined): Promise<SignedIn> {
  const email = `queues-${role ?? "plain"}-${randomUUID()}@example.com`
  const res = await fetch(`${BASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true, ...(role !== undefined && { app_metadata: { role } }) }),
  })
  assert.ok(res.ok, `creating a user with role ${role} failed: ${res.status} ${await res.text()}`)
  const client = createClient({ url: BASE_URL, anonKey: ANON_KEY })
  clients.push(client)
  const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
  assert.ifError(signIn.error)
  const accessToken = signIn.data.session?.accessToken
  assert.ok(accessToken, "sign in returned no access token")
  return { client, accessToken }
}

interface Studio {
  client: Client
  sql: (query: string) => Promise<Record<string, unknown>[]>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Studio as its Queues pages reach the stack: the first admin's session, on `/studio/proxy`. */
async function studioAsAdmin(): Promise<Studio> {
  const auth = createClient({ url: BASE_URL, anonKey: ANON_KEY })
  clients.push(auth)
  const signIn = await auth.auth.signInWithPassword({ email: env("QUEUES_ADMIN_EMAIL"), password: env("QUEUES_ADMIN_PASSWORD") })
  assert.ifError(signIn.error)
  const session = signIn.data.session
  assert.ok(session, "the first admin could not sign in")
  const client = createClient({ url: `${BASE_URL}/studio/proxy`, anonKey: ANON_KEY, initialSession: session })
  clients.push(client)
  const sql = async (query: string): Promise<Record<string, unknown>[]> => {
    const res = await fetch(`${BASE_URL}/studio/proxy/sql`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...studioAuthHeaders(client) },
      body: JSON.stringify({ query }),
    })
    const body: unknown = await res.json()
    assert.ok(res.ok && isRecord(body) && Array.isArray(body["rows"]), `Studio SQL failed: ${res.status} ${JSON.stringify(body)}`)
    return body["rows"].filter(isRecord)
  }
  return { client, sql }
}

interface Taken<T> {
  messages: QueueMessage<T>[]
  /** When the batch arrived, or the wait ended. */
  at: number
}

/**
 * The first batch `handle` delivers within `ms`, marked by `mark` and flushed, or no messages when
 * none arrives. Leaving the loop releases whatever was not marked.
 */
async function take<T>(
  handle: QueueHandle<T>,
  ms: number,
  mark: (batch: QueueBatch<T>, message: QueueMessage<T>) => void = () => {},
): Promise<Taken<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    for await (const batch of handle.consume({ batchSize: 10, signal: controller.signal })) {
      const at = Date.now()
      for (const message of batch.messages) mark(batch, message)
      assert.deepEqual(await batch.flush(), [], "a mark could not be applied")
      return { messages: batch.messages, at }
    }
    return { messages: [], at: Date.now() }
  } finally {
    clearTimeout(timer)
  }
}

function only<T>(taken: Taken<T>, what: string): QueueMessage<T> {
  assert.equal(taken.messages.length, 1, `${what}: expected one message, got ${taken.messages.length}`)
  const [message] = taken.messages
  assert.ok(message)
  return message
}

async function sent(result: Promise<{ error: Error | null }>): Promise<void> {
  const { error } = await result
  assert.ifError(error)
}

let producer: SignedIn
let worker: SignedIn
let plain: SignedIn
let studio: Studio

async function statsOf(queue: string): Promise<QueueStats> {
  const stats = (await fetchQueueStats(studio.client)).find((row) => row.queue === queue)
  assert.ok(stats, `queues.stats() has no row for ${queue}`)
  return stats
}

/**
 * A message is counted once pg_topics has stamped it, which is after the send commits, so the
 * counts are read until they match.
 */
async function assertCounts(queue: string, expected: Partial<QueueStats>): Promise<void> {
  const wanted = { waiting: 0, received: 0, delayed: 0, dead: 0, ...expected }
  const deadline = Date.now() + 10_000
  for (;;) {
    const { waiting, received, delayed, dead } = await statsOf(queue)
    const actual = { waiting, received, delayed, dead }
    if (Date.now() >= deadline || JSON.stringify(actual) === JSON.stringify(wanted)) {
      assert.deepEqual(actual, wanted)
      return
    }
    await sleep(250)
  }
}

/** A `jobs` message. */
function job(note: string): Job {
  return {
    jobId: randomUUID(),
    note,
    count: 42,
    urgent: false,
    locale: "de",
    tags: ["a", "b c", ""],
  }
}

before(async () => {
  producer = await userWithRole("producer")
  worker = await userWithRole("worker")
  plain = await userWithRole(undefined)
  studio = await studioAsAdmin()
})

// Signing out stops each session's refresh timer, which would keep the process running.
after(async () => {
  for (const client of clients) await client.auth.signOut()
})

describe("access rules", () => {
  const first = job('exact body: "quotes", \\ backslash, 雪, newline\n end')

  test("a user the send rule admits can send", async () => {
    await sent(producer.client.queues.jobs.send(first))
    await assertCounts("jobs", { waiting: 1 })
    say("send", `producer sent ${JSON.stringify(first)}`)
  })

  test("everyone else is refused send, and nothing is written", async () => {
    for (const [who, client] of [["a user with no role", plain.client], ["the worker", worker.client], ["anon", anon]] as const) {
      const { error } = await client.queues.jobs.send(job(who))
      assert.ok(error instanceof QueuePermissionError, `${who}: expected QueuePermissionError, got ${error?.message ?? "success"}`)
      say("send", `${who} refused: ${error.code} ${error.message}`)
    }
    // Long enough for a message that was written after all to be stamped and counted.
    await sleep(2_000)
    await assertCounts("jobs", { waiting: 1 })
  })

  test("nobody without the receive rule can receive", async () => {
    for (const [who, client] of [["a user with no role", plain.client], ["the producer", producer.client], ["anon", anon]] as const) {
      await assert.rejects(take(client.queues.jobs, 5_000), QueuePermissionError, `${who} received`)
      say("receive", `${who} refused`)
    }
    await assertCounts("jobs", { waiting: 1 })
  })

  test("only the service role may requeue or read the counts", async () => {
    for (const fn of ["requeue", "stats"]) {
      const args = fn === "requeue" ? { queue: "jobs", id: "0:0" } : {}
      const { error } = await worker.client.rpc(fn, args, { schema: "queues" })
      assert.equal(error?.code, "42501", `${fn}: ${error?.message ?? "succeeded"}`)
    }
  })

  test("a worker receives the exact body and acks it, and it does not come back", async () => {
    const received = only(await take(worker.client.queues.jobs, 15_000, (batch, m) => batch.ack(m)), "first receive")
    say("ack", `worker received id=${received.id} attempt=${received.attempt} body=${JSON.stringify(received.message)}`)
    assert.deepEqual(received.message, first)
    assert.equal(received.attempt, 1)
    say("ack", "acked; watching past the 10 s visibility")
    assert.deepEqual((await take(worker.client.queues.jobs, 13_000)).messages, [], "an acked message came back")
    await assertCounts("jobs", {})
    say("ack", "nothing came back; stats are all zero")
  })
})

describe("retry", () => {
  test("a retried message comes back with a higher attempt, after its backoff", async () => {
    const body = job("retry me")
    await sent(producer.client.queues.jobs.send(body))
    const jobs = worker.client.queues.jobs

    let retriedAt = 0
    const retry = (batch: QueueBatch<Job>, m: QueueMessage<Job>): void => {
      retriedAt = Date.now()
      batch.retry(m)
    }
    const one = only(await take(jobs, 15_000, retry), "attempt 1")
    assert.equal(one.attempt, 1)
    say("retry", `received id=${one.id} attempt=1, marked retry (backoff 3 s)`)
    assert.deepEqual((await take(jobs, 1_500)).messages, [], "it came back before its backoff")

    // The backoff doubles: 3 s after the first failure, 6 s after the second.
    for (const [attempt, backoffMs] of [[2, 3_000], [3, 6_000]] as const) {
      const failedAt = retriedAt
      const mark = attempt === 3 ? (batch: QueueBatch<Job>, m: QueueMessage<Job>) => batch.ack(m) : retry
      const taken = await take(jobs, backoffMs + 20_000, mark)
      const message = only(taken, `attempt ${attempt}`)
      const waited = taken.at - failedAt
      say("retry", `received id=${message.id} attempt=${message.attempt} after ${(waited / 1000).toFixed(1)}s`)
      assert.equal(message.attempt, attempt)
      assert.deepEqual(message.message, body)
      assert.ok(waited >= backoffMs, `attempt ${attempt} came after ${waited}ms, before its ${backoffMs}ms backoff`)
    }
    await assertCounts("jobs", {})
  })
})

describe("dead letters", () => {
  const body = job("always fails")
  let deadId = ""

  test("a message that fails `attempts` times becomes a dead letter", async () => {
    await sent(producer.client.queues.jobs.send(body))
    const jobs = worker.client.queues.jobs
    for (const attempt of [1, 2, 3]) {
      const message = only(await take(jobs, 30_000, (batch, m) => batch.retry(m)), `attempt ${attempt}`)
      assert.equal(message.attempt, attempt)
      deadId = message.id
      say("dead", `received id=${message.id} attempt=${message.attempt}, marked retry`)
    }
    // A fourth delivery would be due 12 s after the third failure.
    assert.deepEqual((await take(jobs, 15_000)).messages, [], "a fourth attempt was delivered")
    await assertCounts("jobs", { dead: 1 })
    say("dead", "no fourth attempt; queues.stats() says dead=1")
  })

  test("Studio's Queues pages can read the queues and the dead letter", async () => {
    const queues = (await studio.sql(CONFIG_SQL)).map(mapConfig)
    assert.deepEqual(queues.map((q) => q.queue), ["handled", "jobs", "later", "nudged"])
    assert.ok(queues.every((q) => q.readable), "Studio's role may not read a queue")

    const letters = (await studio.sql(deadSql("jobs", 0))).map(mapDead)
    assert.equal(letters.length, 1)
    const [letter] = letters
    assert.ok(letter)
    say("dead", `Studio dead letter: id=${letter.id} attempts=${letter.attempts} reason=${JSON.stringify(letter.reason)}`)
    assert.equal(letter.id, deadId)
    assert.equal(letter.attempts, 3)
    assert.equal(letter.gone, false)
    assert.deepEqual(letter.message, body)
    assert.equal(mapDeadCount((await studio.sql(deadCountSql("jobs")))[0]).total, 1)
  })

  test("requeue brings it back and it can be handled", async () => {
    await requeueDead(studio.client, "jobs", deadId)
    say("dead", `requeued ${deadId} through Studio's proxy`)
    const again = only(await take(worker.client.queues.jobs, 15_000, (batch, m) => batch.ack(m)), "after requeue")
    say("dead", `received id=${again.id} attempt=${again.attempt}, acked`)
    assert.equal(again.attempt, 1)
    assert.deepEqual(again.message, body)
    await assertCounts("jobs", {})
  })
})

interface HandlerCall {
  scheduledBy: string
  queue: string
  messages: { id: string; attempt: number; message: unknown; sentAt: string }[]
}

function isDelivery(value: unknown): value is HandlerCall["messages"][number] {
  return isRecord(value) && typeof value["id"] === "string" && typeof value["attempt"] === "number" && typeof value["sentAt"] === "string" && "message" in value
}

/** The calls the handler recorded that carried the message with `caseId`. */
async function handlerCalls(caseId: string): Promise<HandlerCall[]> {
  const { data, error } = await service.from("handler_call").select("scheduledBy,request")
  assert.ifError(error)
  assert.ok(Array.isArray(data))
  return data.filter(isRecord).flatMap((row) => {
    const request: unknown = JSON.parse(String(row["request"]))
    if (!isRecord(request) || !Array.isArray(request["messages"])) return []
    const messages = request["messages"].filter(isDelivery)
    if (!messages.some((m) => isRecord(m.message) && m.message["caseId"] === caseId)) return []
    return [{ scheduledBy: String(row["scheduledBy"]), queue: String(request["queue"]), messages }]
  })
}

async function finishedRuns(count: number) {
  return until(`${count} finished handler runs`, 30_000, async () => {
    const runs = (await fetchRuns(studio.client, "queue:handled", 50)).filter((run) => run.status !== "running")
    return runs.length >= count ? runs : undefined
  })
}

describe("declared handler", () => {
  test("the server calls the function with the batch, and success acks it", async () => {
    const message = { caseId: randomUUID(), outcome: "ack" as const }
    await sent(producer.client.queues.handled.send(message))
    const calls = await until("the handler call", 30_000, async () => {
      const found = await handlerCalls(message.caseId)
      return found.length > 0 ? found : undefined
    })
    const [call] = calls
    assert.ok(call)
    say("handler", `called as ${call.scheduledBy} with ${JSON.stringify({ queue: call.queue, messages: call.messages })}`)
    assert.equal(call.scheduledBy, "queue:handled")
    assert.equal(call.queue, "handled")
    assert.equal(call.messages.length, 1)
    assert.equal(call.messages[0]?.attempt, 1)
    assert.deepEqual(call.messages[0]?.message, message)

    const [run] = await finishedRuns(1)
    assert.equal(run?.status, "ok", run?.error)
    assert.equal(run.trigger, "queue")
    assert.deepEqual(run.detail, { ids: [call.messages[0]?.id], acked: 1, retried: 0, dead: 0 })
    // Past the 2 s backoff, so a message that was not acked would have been handed over again.
    await sleep(5_000)
    assert.equal((await handlerCalls(message.caseId)).length, 1, "an acked message was delivered again")
    await assertCounts("handled", {})
  })

  test("a failing handler retries and then dead letters", async () => {
    const message = { caseId: randomUUID(), outcome: "fail" as const }
    const sentFrom = Date.now()
    await sent(producer.client.queues.handled.send(message))
    await until("the dead letter", 60_000, async () => ((await statsOf("handled")).dead === 1 ? true : undefined))
    assert.ok(Date.now() - sentFrom >= 2_000, "it was dead-lettered without waiting its backoff")

    const calls = await handlerCalls(message.caseId)
    assert.deepEqual(calls.map((c) => c.messages[0]?.attempt).sort(), [1, 2])
    // The server records a 5xx answer as `unavailable`, as it does for a timed job.
    const failed = (await finishedRuns(3)).filter((run) => run.status !== "ok")
    assert.deepEqual(failed.map((run) => run.error), ["function answered 500", "function answered 500"])
    for (const run of failed) assert.deepEqual(run.detail?.ids, [calls[0]?.messages[0]?.id])
    await assertCounts("handled", { dead: 1 })
    say("handler", `attempts 1 and 2 answered 500 (run status ${failed[0]?.status}), then queues.stats() says dead=1`)
  })
})

describe("who may call a handler", () => {
  async function call(headers: Record<string, string>, path = ""): Promise<{ status: number; body: string }> {
    const res = await fetch(`${HANDLER_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ queue: "handled", messages: [] }),
    })
    return { status: res.status, body: await res.text() }
  }

  test("an outside call is refused with 403, with any credential but the service role bearer", async () => {
    const outsiders: [string, Record<string, string>, string][] = [
      ["no credential", {}, ""],
      ["the anon key", { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` }, ""],
      ["a signed-in user", { apikey: ANON_KEY, Authorization: `Bearer ${producer.accessToken}` }, ""],
      ["the service key as apikey only", { apikey: SERVICE_ROLE_KEY }, ""],
      ["a path below the function", { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` }, "/below"],
    ]
    for (const [who, headers, path] of outsiders) {
      const res = await call(headers, path)
      say("403", `${who}: ${res.status} ${res.body}`)
      assert.equal(res.status, 403, `${who} got ${res.status}: ${res.body}`)
      assert.match(res.body, /"code":\s*"queue_handler"/, who)
    }
  })

  test("the same call with the service role key is let through", async () => {
    const res = await call({ apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` })
    say("403", `service role: ${res.status} ${res.body}`)
    assert.equal(res.status, 200, res.body)
    assert.deepEqual(JSON.parse(res.body), { ack: [] })
  })
})

describe("delay and wake-up", () => {
  test("a delayed send is not delivered early", async () => {
    const message = { jobId: randomUUID() }
    const sentFrom = Date.now()
    await sent(producer.client.queues.later.send(message, { delay: "8 seconds" }))
    await assertCounts("later", { delayed: 1 })
    const taken = await take(worker.client.queues.later, 45_000, (batch, m) => batch.ack(m))
    const received = only(taken, "delayed message")
    const waited = taken.at - sentFrom
    say("delay", `sent with delay 8 s, received after ${(waited / 1000).toFixed(1)}s`)
    assert.ok(waited >= 8_000, `delivered after ${waited}ms, before its 8 s delay`)
    assert.deepEqual(received.message, message)
    await assertCounts("later", {})
  })

  test("a waiting consumer is woken over realtime well before its next poll", async () => {
    const waiting = take(worker.client.queues.nudged, 45_000, (batch, m) => batch.ack(m))
    // The poll backoff reads at about 0, 1, 3, 7, 15 and 31 s, so a send at 17 s is 14 s from the
    // next poll: only the nudge can deliver it sooner.
    await sleep(17_000)
    const sentFrom = Date.now()
    await sent(producer.client.queues.nudged.send({ jobId: randomUUID() }))
    const taken = await waiting
    only(taken, "nudged message")
    const latency = taken.at - sentFrom
    say("nudge", `a consumer idle for 17 s received ${latency}ms after the send`)
    assert.ok(latency < 4_000, `received ${latency}ms after the send: the nudge did not wake it`)
  })
})
