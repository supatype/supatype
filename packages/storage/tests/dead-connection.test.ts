/**
 * The database's machine dies without closing its connections. node-postgres with its defaults
 * waits for Linux to give up, about 15 minutes, on every connection it holds.
 */
import { createServer } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakePostgres, within, type FakePostgres, type Reply } from "./support/fake-postgres.js"
import { sign, startService } from "./support/stack.js"

const BUCKET = { id: "avatars", name: "avatars", public: false, access_mode: "private", file_size_limit: 1000 }
let db: FakePostgres
let silentOn: string | null = null
const saved = { ...process.env }

function answer(sql: string): Reply {
  if (silentOn !== null && sql.startsWith(silentOn)) return "silent"
  if (sql.includes("FROM storage.buckets")) return [BUCKET]
  return []
}

/** The service's database module, pointed at `url`. */
async function databaseAt(url: string) {
  Object.assign(process.env, {
    JWT_SECRET: "dead-connection-test-secret",
    DATABASE_URL: url,
    S3_ACCESS_KEY: "id",
    S3_SECRET_KEY: "secret",
  })
  vi.resetModules()
  return import("../src/db.js")
}

const service = { role: "service_role", sub: "1" }

beforeEach(async () => {
  silentOn = null
  db = await fakePostgres(answer)
})

afterEach(async () => {
  process.env = { ...saved }
  await db.close()
})

describe("a connection that has gone silent", () => {
  it("is given up and replaced by the pool", async () => {
    const storage = await databaseAt(db.url)
    await storage.listBuckets()
    db.goSilent()

    await expect(within("the silent query", 13_000, storage.listBuckets())).rejects.toThrow("Query read timeout")
    await within("the next query", 3_000, storage.listBuckets())

    expect(db.opened()).toBe(2)
  }, 25_000)

  it("is given up once, not again on rollback, inside a transaction", async () => {
    const storage = await databaseAt(db.url)
    await storage.listBuckets()
    db.goSilent()

    const read = storage.readVerdict("avatars", "a.txt", service)
    await expect(within("the silent transaction", 13_000, read)).rejects.toThrow("Query read timeout")
    await within("the next transaction", 3_000, storage.readVerdict("avatars", "a.txt", service))

    expect(db.opened()).toBe(2)
  }, 25_000)

  it("says the outcome is unknown when the commit is never answered", async () => {
    silentOn = "COMMIT"
    const storage = await databaseAt(db.url)
    const write = { bucketId: "avatars", name: "a.txt", metadata: {} }

    const commit = storage.commitUploadAs(service, write, false, "v1")

    await expect(within("the commit", 13_000, commit)).rejects.toBeInstanceOf(storage.CommitUnknown)
  }, 20_000)

  it("is given up while connecting", async () => {
    const mute = createServer(() => undefined)
    await new Promise<void>((resolve) => mute.listen(0, "127.0.0.1", resolve))
    const address = mute.address()
    if (address === null || typeof address === "string") throw new Error("the test server has no port")
    const storage = await databaseAt(`postgres://u:p@127.0.0.1:${address.port}/d`)

    await expect(within("the connect", 8_000, storage.listBuckets())).rejects.toThrow(/timeout/i)
    mute.close()
  }, 15_000)
})

describe("a query that may run past the pool's limit", () => {
  it.each([
    ["the schema bootstrap", "CREATE SCHEMA", (s: Storage) => s.ensureSchema()],
    ["emptying a bucket", "DELETE FROM storage.objects", (s: Storage) => s.emptyBucket("avatars", async () => {})],
    ["the usage total", "SELECT COALESCE", (s: Storage) => s.getTotalStorageUsage()],
    ["a folder listing", "WITH scoped", (s: Storage) => s.listFolderAs(service, "avatars", FOLDER)],
  ])("is waited for: %s", async (_, start, call) => {
    let slowed = false
    await db.close()
    db = await fakePostgres((sql) => {
      if (slowed || !sql.includes(start)) return []
      slowed = true
      return { rows: [], delayMs: 11_000 }
    })

    await call(await databaseAt(db.url))

    expect(slowed).toBe(true)
  }, 25_000)
})

describe("an upload whose commit is never answered", () => {
  it("keeps the stored bytes, which the row may now point at", async () => {
    silentOn = "COMMIT"
    const deleted: string[][] = []
    vi.doMock("../src/object-store.js", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../src/object-store.js")>()),
      putObject: async () => {},
      deleteObjects: async (_bucket: string, keys: string[]) => void deleted.push(keys),
    }))
    await databaseAt(db.url)
    const { server, base } = await startService(db.url, process.env["JWT_SECRET"]!)
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)

    const res = await fetch(`${base}/object/avatars/a.txt`, {
      method: "POST",
      headers: { authorization: `Bearer ${sign(process.env["JWT_SECRET"]!, { role: "service_role", sub: "1" })}` },
      body: "hello",
    })

    expect(res.status).toBe(500)
    expect(deleted).toEqual([])
    server.close()
    error.mockRestore()
    vi.doUnmock("../src/object-store.js")
  }, 25_000)
})

describe("a pool with every connection busy", () => {
  it("keeps a query waiting for one, however long that takes", async () => {
    let slow = 10
    await db.close()
    db = await fakePostgres(() => (slow-- > 0 ? { rows: [], delayMs: 6_000 } : []))
    const storage = await databaseAt(db.url)
    const busy = Array.from({ length: 10 }, () => storage.listBuckets())

    await expect(storage.listBuckets()).resolves.toEqual([])

    await Promise.all(busy)
    expect(db.opened()).toBe(10)
  }, 25_000)
})

describe("a connection that fails", () => {
  it("does not crash the process while checked out", async () => {
    const storage = await databaseAt(db.url)

    await storage
      .emptyBucket("avatars", async () => {
        db.disconnect()
        await new Promise((resolve) => setTimeout(resolve, 200))
      })
      .catch(() => undefined)

    await within("the next query", 3_000, storage.listBuckets())
  })

  it("does not crash the process while idle", async () => {
    const storage = await databaseAt(db.url)
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await storage.listBuckets()

    db.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 200))

    await within("the next query", 3_000, storage.listBuckets())
    error.mockRestore()
  })
})

type Storage = Awaited<ReturnType<typeof databaseAt>>
const FOLDER = { folder: "", search: "", limit: 10, offset: 0 }
