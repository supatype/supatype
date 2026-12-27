import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { insertRow } from "./fixtures/slot-rows.js"

/**
 * A slot position that cannot be read (3 Dec 2026).
 *
 * A read the database refuses does not move the slot, so the next read is of the same WAL and is
 * refused the same way. That was retried at once and forever: every 8 seconds for six hours, each
 * attempt leaving the backend larger, until Postgres was killed for memory. The retries are now
 * spaced out and counted, and after `MAX_FAILED_READS` at one position the slot is moved past it.
 *
 * The database here is a stand-in that refuses the first fetch for as long as `db.unreadable` is
 * set. `replication-large-transaction.integration.test.ts` asserts the same against a real slot.
 */
const db = vi.hoisted(() => ({
  queries: [] as string[],
  unreadable: true,
  position: "0/100",
  pages: [] as { data: string }[][],
}))

vi.mock("pg", () => {
  class Client {
    on(): void {}
    async connect(): Promise<void> {}
    async end(): Promise<void> {}
    async query(text: string): Promise<{ rows: unknown[] }> {
      db.queries.push(text)
      if (text.includes("pg_drop_replication_slot")) return { rows: [] }
      if (text.includes("pg_replication_slot_advance")) {
        db.unreadable = false
        db.position = "0/900"
        return { rows: [{ position: db.position }] }
      }
      if (text.includes("AS behind")) return { rows: [{ behind: db.unreadable || db.pages.length > 0 }] }
      if (text.includes("AS position")) return { rows: [{ position: db.position }] }
      if (text.startsWith("FETCH")) return fetchPage()
      if (text.includes("pg_replication_slots")) return { rows: [{}] }
      return { rows: [] }
    }
  }
  function fetchPage(): { rows: unknown[] } {
    if (db.unreadable) throw Object.assign(new Error("temporary file size exceeds temp_file_limit"), { code: "53400" })
    return { rows: db.pages.shift() ?? [] }
  }
  return { default: { Client } }
})

const { ReplicationListener, MAX_FAILED_READS } = await import("../src/replication.js")

const POLL_MS = 100
const reads = (): number => db.queries.filter((q) => q.startsWith("FETCH")).length
const skips = (): number => db.queries.filter((q) => q.includes("pg_replication_slot_advance")).length

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  db.queries.length = 0
  db.unreadable = true
  db.position = "0/100"
  db.pages = []
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function started(): Promise<InstanceType<typeof ReplicationListener>> {
  const listener = new ReplicationListener({
    databaseUrl: "postgres://nobody@127.0.0.1:1/none",
    slotName: "s",
    pollInterval: POLL_MS,
  })
  await listener.start()
  return listener
}

describe("a slot position that cannot be read", () => {
  it("is not read again at once", async () => {
    const listener = await started()
    listener.onChange(() => undefined)
    // Nine polls fall inside the wait after the first refusal; each used to be another read.
    await vi.advanceTimersByTimeAsync(POLL_MS * 9)
    expect(reads()).toBe(1)
    expect(skips()).toBe(0)
    await listener.stop()
  })

  it("is skipped after the last allowed attempt, and what was dropped is reported once", async () => {
    const skipped: unknown[] = []
    const listener = await started()
    listener.onChange(() => undefined)
    listener.onChangesSkipped((range) => void skipped.push(range))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reads()).toBe(MAX_FAILED_READS)
    expect(skips()).toBe(1)
    expect(skipped).toEqual([{ from: "0/100", to: "0/900" }])
    await listener.stop()
  })

  it("delivers what is read after the skip", async () => {
    const delivered: unknown[] = []
    const listener = await started()
    listener.onChange((change) => void delivered.push(change.newRecord))
    await vi.advanceTimersByTimeAsync(10_000)
    db.pages = [[{ data: insertRow({ id: ["integer", "7"] }) }]]
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(delivered).toEqual([{ id: 7 }])
    await listener.stop()
  })

  it("starts counting again when the slot has moved between failures", async () => {
    const listener = await started()
    listener.onChange(() => undefined)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(reads()).toBe(2)
    // Something was read and confirmed in between, so the next refusal is of different WAL.
    db.position = "0/200"
    await vi.advanceTimersByTimeAsync(2_500)
    expect(skips(), "a first failure at a new position, not a third at the old one").toBe(0)
    await listener.stop()
  })
})
