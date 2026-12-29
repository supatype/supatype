/**
 * The delivery pool and the database's machine: connections that go silent without closing must be
 * given up and replaced, and a connection that fails must not take the process with it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RlsFilter } from "../src/rls.js"
import type { Queryable } from "../src/channel-db.js"
import { fakePostgres, within, type FakePostgres } from "./fixtures/fake-postgres.js"

let db: FakePostgres
let filter: RlsFilter

const ask = (q: Queryable): Promise<unknown> => q.query("SELECT 1")

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  db = await fakePostgres()
  filter = new RlsFilter(db.url)
})

afterEach(async () => {
  await db.close()
  vi.restoreAllMocks()
})

describe("the delivery pool on a connection that has gone silent", () => {
  it.each([
    ["the service's own questions", () => filter.asService(ask)],
    ["a caller's rule", () => filter.asCaller({ role: "anon" }, ask)],
  ])("gives up on it for %s, once, and uses a new one", async (_, call) => {
    await call()
    db.goSilent()

    await expect(within("the silent query", 13_000, call())).rejects.toThrow("Query read timeout")
    await within("the next query", 3_000, call())

    expect(db.opened()).toBe(2)
  }, 25_000)

  it("gives up on connecting to a server that never answers", async () => {
    const mute = await import("node:net").then(({ createServer }) => createServer(() => undefined))
    await new Promise<void>((resolve) => mute.listen(0, "127.0.0.1", resolve))
    const address = mute.address()
    if (address === null || typeof address === "string") throw new Error("the test server has no port")
    const unanswered = new RlsFilter(`postgres://u:p@127.0.0.1:${address.port}/d`)

    await expect(within("the connect", 8_000, unanswered.walPosition())).rejects.toThrow(/timeout/i)
    mute.close()
  }, 15_000)

  it("keeps a query waiting for a pooled connection, however long that takes", async () => {
    let slow = 10
    await db.close()
    db = await fakePostgres(() => (slow-- > 0 ? { rows: [], delayMs: 6_000 } : []))
    filter = new RlsFilter(db.url)
    const busy = Array.from({ length: 10 }, () => filter.asService(ask))

    await filter.asService(ask)

    await Promise.all(busy)
    expect(db.opened()).toBe(10)
  }, 25_000)

  it("survives a connection closed while it is checked out", async () => {
    await filter.asService(async () => {
      db.disconnect()
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    await within("the next query", 3_000, filter.asService(ask))
  })
})
