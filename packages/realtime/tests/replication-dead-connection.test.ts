/**
 * The database's machine dies without closing its connections, and the slot poll waits for an
 * answer that never comes. The service asks, over a new connection, whether its backend is still
 * there, and only drops the old connection when it is not: a slow decode is left to finish.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ReplicationListener, SLOT_BEHIND_QUERY } from "../src/replication.js"
import { fakePostgres, within, type FakePostgres, type Reply, type Row } from "./fixtures/fake-postgres.js"
import { insertRow } from "./fixtures/slot-rows.js"
import { until } from "./fixtures/until.js"

let db: FakePostgres
let listener: ReplicationListener
let changes: Row[][] = []
let readDelayMs = 0
let probes = 0

function answer(sql: string, pid: number, params: string[]): Reply {
  if (sql.includes("pg_backend_pid()")) return [{ pid, started: `${pid}.5` }]
  if (sql.includes("AS present")) {
    probes++
    return [{ present: db.livePids().includes(Number(params[0])) }]
  }
  if (sql === SLOT_BEHIND_QUERY) return [{ behind: true }]
  if (sql.startsWith("FETCH")) return { rows: changes.shift() ?? [], delayMs: readDelayMs }
  if (sql.includes("pg_replication_slots")) return [{ present: true }]
  return []
}

const change = (id: string): Row[] => [{ data: insertRow({ id: ["integer", id] }) }]

async function listening(pollInterval: number): Promise<unknown[]> {
  listener = new ReplicationListener({ databaseUrl: db.url, slotName: "s", pollInterval, probeAfterMs: 300 })
  const delivered: unknown[] = []
  listener.onChange((c) => void delivered.push(c.newRecord))
  await listener.start()
  return delivered
}

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  changes = []
  readDelayMs = 0
  probes = 0
  db = await fakePostgres(answer)
})

afterEach(async () => {
  await within("stop", 2_000, listener.stop()).catch(() => undefined)
  await db.close()
  vi.restoreAllMocks()
})

describe("a poll on a connection that has gone silent", () => {
  it("drops the connection once the database says the backend is gone, and reads again", async () => {
    changes = [change("1")]
    const delivered = await listening(50)
    await until("the first change", () => delivered.length === 1, 3_000)

    db.goSilent()
    changes = [change("2")]

    await until("a change after the silence", () => delivered.length === 2, 5_000)
    expect(delivered).toEqual([{ id: 1 }, { id: 2 }])
    expect(listener.isConnected()).toBe(true)
  })
})

describe("a poll that is slow on a live connection", () => {
  it("is asked after and left to finish", async () => {
    readDelayMs = 1_500
    changes = [change("3")]
    const delivered = await listening(50)

    await until("the slow read's change", () => delivered.length === 1, 5_000)

    expect(probes).toBeGreaterThanOrEqual(2)
    // The slot's connection is the only one that reads it: it was never replaced.
    expect(db.statements.filter((s) => s.startsWith("SET statement_timeout"))).toHaveLength(1)
  })
})

describe("stopping while the idle connection is silent", () => {
  it("does not wait for the server to close it", async () => {
    await listening(60_000)
    await until("the first poll", () => db.statements.includes("COMMIT"), 3_000)

    db.goSilent()

    await within("stop", 8_000, listener.stop())
  }, 15_000)
})
