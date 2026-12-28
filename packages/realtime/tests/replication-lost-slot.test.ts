import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { insertRow } from "./fixtures/slot-rows.js"
import { connect, settle, subscribe, ANY_PORT, testEnv, userToken } from "./fixtures/socket.js"
import { undeclaredChannels } from "./fixtures/fake-channel-db.js"

/**
 * A slot Postgres has invalidated, which can never be read again.
 *
 * Replication slots are not copied between the two copies of a CloudNativePG database, so a primary
 * that fails over and later back finds its old slot, invalidated (`wal_status` is `lost`). The
 * service used to keep it because a slot of that name existed, then fail every read, and failed
 * again trying to skip past it, about 20 times a second for good.
 *
 * The database here is a stand-in with one slot. `replication-lost-slot.integration.test.ts`
 * asserts the same against a slot Postgres has really invalidated.
 */
const db = vi.hoisted(() => ({
  queries: [] as string[],
  slot: "healthy" as "healthy" | "lost" | "none",
  active: false,
  dropFails: false,
  createFails: false,
  readFails: false,
  pages: [] as { data: string }[][],
  connected: Promise.resolve(),
}))

vi.mock("pg", () => {
  const failure = (code: string, message: string): Error => Object.assign(new Error(message), { code })
  function drop(): { rows: unknown[] } {
    if (db.slot !== "lost" || db.active) return { rows: [] }
    if (db.dropFails) throw failure("55006", "replication slot is active")
    db.slot = "none"
    return { rows: [{ reason: "rows_removed", position: "0/100" }] }
  }
  function create(): { rows: unknown[] } {
    if (db.createFails) throw failure("53400", "all replication slots are in use")
    db.slot = "healthy"
    return { rows: [] }
  }
  function fetchPage(): { rows: unknown[] } {
    if (db.slot === "lost") throw failure("55000", 'can no longer access replication slot "s"')
    if (db.slot === "none") throw failure("42704", 'replication slot "s" does not exist')
    if (db.readFails) throw failure("53400", "temporary file size exceeds temp_file_limit")
    return { rows: db.pages.shift() ?? [] }
  }
  function answer(text: string): { rows: unknown[] } {
    if (text.includes("pg_drop_replication_slot")) return drop()
    if (text.includes("pg_create_logical_replication_slot")) return create()
    if (text.includes("pg_replication_slot_advance")) throw failure("55000", "cannot advance")
    if (text.includes("AS behind")) return { rows: db.slot === "none" ? [] : [{ behind: true }] }
    if (text.includes("AS position")) return { rows: [{ position: "0/900" }] }
    if (text.startsWith("FETCH")) return fetchPage()
    if (text.includes("pg_replication_slots")) return { rows: db.slot === "none" ? [] : [{}] }
    return { rows: [] }
  }
  class Client {
    on(): void {}
    async connect(): Promise<void> {
      await db.connected
    }
    async end(): Promise<void> {}
    async query(text: string): Promise<{ rows: unknown[] }> {
      db.queries.push(text)
      return answer(text)
    }
  }
  class Pool {
    on(): void {}
    async end(): Promise<void> {}
  }
  return { default: { Client, Pool } }
})

const { ReplicationListener } = await import("../src/replication.js")
const { RealtimeServer } = await import("../src/server.js")

const POLL_MS = 100
const count = (part: string): number => db.queries.filter((q) => q.includes(part)).length
const drops = (): number => count("pg_drop_replication_slot")
const creates = (): number => count("pg_create_logical_replication_slot")
const reads = (): number => db.queries.filter((q) => q.startsWith("FETCH")).length
const REPLACED = [{ from: "0/100", to: "0/900" }]

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  db.queries.length = 0
  db.slot = "healthy"
  db.active = false
  db.dropFails = false
  db.createFails = false
  db.readFails = false
  db.pages = []
  db.connected = Promise.resolve()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function started() {
  const listener = new ReplicationListener({
    databaseUrl: "postgres://nobody@127.0.0.1:1/none",
    slotName: "s",
    pollInterval: POLL_MS,
  })
  const skipped: unknown[] = []
  const delivered: unknown[] = []
  listener.onChange((change) => void delivered.push(change.newRecord))
  listener.onChangesSkipped((range) => void skipped.push(range))
  await listener.start()
  return { listener, skipped, delivered }
}

describe("an invalidated slot found when connecting", () => {
  beforeEach(() => vi.useFakeTimers())

  it("is replaced, and the gap is reported once with one line naming the reason", async () => {
    db.slot = "lost"
    const { listener, skipped, delivered } = await started()
    db.pages = [[{ data: insertRow({ id: ["integer", "7"] }) }]]
    await vi.advanceTimersByTimeAsync(10_000)
    expect([drops(), creates()]).toEqual([1, 1])
    expect(skipped).toEqual(REPLACED)
    expect(delivered).toEqual([{ id: 7 }])
    const lines = vi.mocked(console.error).mock.calls.map((call) => String(call[0]))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/"s".*rows_removed.*0\/100.*0\/900/)
    await listener.stop()
  })

  it("is left alone while another session holds it", async () => {
    db.slot = "lost"
    db.active = true
    const { listener, skipped } = await started()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(db.slot).toBe("lost")
    expect(creates()).toBe(0)
    expect(skipped).toEqual([])
    await listener.stop()
  })

  it("is retried with a growing wait while it cannot be dropped", async () => {
    db.slot = "lost"
    db.dropFails = true
    const { listener, skipped } = await started()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(drops()).toBeGreaterThan(1)
    expect(drops()).toBeLessThanOrEqual(5)
    db.dropFails = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(skipped).toEqual(REPLACED)
    await listener.stop()
  })

  it("is retried with a growing wait while a new one cannot be made, then reported once", async () => {
    db.slot = "lost"
    db.createFails = true
    const { listener, skipped } = await started()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(creates()).toBeGreaterThan(1)
    expect(creates()).toBeLessThanOrEqual(5)
    expect(reads()).toBeLessThanOrEqual(5)
    expect(skipped).toEqual([])
    db.createFails = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(skipped).toHaveLength(1)
    await listener.stop()
  })
})

describe("a slot lost while the service runs", () => {
  beforeEach(() => vi.useFakeTimers())

  it("is replaced on the first read that fails, and changes are delivered again", async () => {
    const { listener, skipped, delivered } = await started()
    db.slot = "lost"
    await vi.advanceTimersByTimeAsync(POLL_MS)
    db.pages = [[{ data: insertRow({ id: ["integer", "8"] }) }]]
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(skipped).toEqual(REPLACED)
    expect(delivered).toEqual([{ id: 8 }])
    await listener.stop()
  })

  it("is made again, and reported, when it is gone altogether", async () => {
    const { listener, skipped } = await started()
    db.slot = "none"
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(creates()).toBe(1)
    expect(skipped).toHaveLength(1)
    await listener.stop()
  })

  it("is not dropped for a read that fails on a healthy slot", async () => {
    const { listener } = await started()
    db.readFails = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(db.slot).toBe("healthy")
    expect(creates()).toBe(0)
    await listener.stop()
  })

  it("backs off when skipping an unreadable position fails", async () => {
    const { listener } = await started()
    db.readFails = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(count("pg_replication_slot_advance")).toBeLessThanOrEqual(6)
    await listener.stop()
  })
})

describe("a slot that was never there", () => {
  it("is made on the first connect with nothing to report", async () => {
    db.slot = "none"
    const { listener, skipped } = await started()
    expect(creates()).toBe(1)
    expect(skipped).toEqual([])
    await listener.stop()
  })
})

describe("a slot replaced on the first connect", () => {
  it("is announced to a channel joined before the database answered", async () => {
    db.slot = "lost"
    let answer: () => void = () => undefined
    db.connected = new Promise((resolve) => (answer = resolve))
    vi.spyOn(console, "log").mockImplementation(() => undefined)
    const server = new RealtimeServer(testEnv(ANY_PORT), {
      channelDb: undeclaredChannels(),
      topicStamps: { start: () => undefined, stop: async () => undefined },
    })
    await server.start()
    const peer = await connect(server.port, userToken("subscriber"))
    await subscribe(peer, "notes", { table: "note" })

    answer()
    await server.waitForReplicationStartup()
    await settle(peer)

    const notices = peer.frames.filter((m) => m.type === "system" && m.code === "changes_skipped")
    expect(notices).toHaveLength(1)
    peer.close()
    await server.stop()
  })
})
