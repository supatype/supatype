import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../src/dev-api-keys.js", () => ({
  configuredServiceRoleKey: () => "test-service-role-key",
}))
vi.mock("../src/resolve-api-url.js", () => ({
  resolveProjectApiUrl: () => "http://localhost:1234",
}))

/**
 * After a schema apply, a push asks the server to sign tables up for the row cache and says what
 * came of it. A server that is not running, or is older than the endpoint, is not an error.
 */
const model = (table: string, cache: unknown) => ({
  name: table,
  annotations: { db: { tableName: table }, platform: { cache } },
})
const withRows = { models: [model("company", { enabled: true, rows: true })] }
const withoutRows = { models: [model("company", { enabled: true })] }

const original = globalThis.fetch
let calls: { url: string; method: string; auth: string | null; body: unknown }[] = []

function serverAnswers(status: number, body: unknown): void {
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    calls.push({ url: String(url), method: init?.method ?? "GET", auth: headers.get("authorization"), body: init?.body })
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
}

function serverIsDown(): void {
  globalThis.fetch = vi.fn(async () => {
    throw new TypeError("fetch failed")
  }) as typeof fetch
}

beforeEach(() => {
  calls = []
})
afterEach(() => {
  globalThis.fetch = original
})

async function notes(ast: unknown): Promise<string[]> {
  const { rowCacheReconcileNotes } = await import("../src/rowcache-reconcile.js")
  return rowCacheReconcileNotes(process.cwd(), ast)
}

describe("the row cache reconcile after a push", () => {
  it("POSTs with the service role key and no body, and never PATCHes the operator config", async () => {
    serverAnswers(200, {})
    await notes(withRows)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      url: "http://localhost:1234/admin/v1/cache/rowcache/reconcile",
      method: "POST",
      auth: "Bearer test-service-role-key",
      body: undefined,
    })
  })

  it("names the tables that were registered and unregistered", async () => {
    serverAnswers(200, { registered: ["company", "job_post"], unregistered: ["old_thing"] })
    expect(await notes(withRows)).toEqual([
      "Row cache: registered company, job_post",
      "Row cache: unregistered old_thing",
    ])
  })

  it("reports a skipped table with the server's reason", async () => {
    serverAnswers(200, {
      skipped: [{ table: "audit_log", reason: "no primary key, so there is no row key to cache by" }],
    })
    expect(await notes(withRows)).toEqual([
      "Row cache: skipped audit_log (no primary key, so there is no row key to cache by)",
    ])
  })

  it("says nothing when nothing changed", async () => {
    serverAnswers(200, {})
    expect(await notes(withRows)).toEqual([])
  })

  it("reports a reconcile error the server returned in a 200", async () => {
    serverAnswers(200, { error: "database busy" })
    expect(await notes(withRows)).toEqual(["Row cache: the server could not reconcile: database busy"])
  })

  it("explains an older server (404) as signing up later, not as an error", async () => {
    serverAnswers(404, { error: "not found" })
    const [line, ...rest] = await notes(withRows)
    expect(rest).toEqual([])
    expect(line).toContain("Row cache:")
    expect(line).toContain("picks up the new schema")
    expect(line).not.toMatch(/fail|error/i)
  })

  it("carries the server's own error on a failed answer", async () => {
    serverAnswers(503, { error: "this gateway has no database of its own" })
    expect(await notes(withRows)).toEqual([
      "Row cache: the server answered HTTP 503 (this gateway has no database of its own), it signs tables up when the server picks up the new schema.",
    ])
  })

  it("stays quiet about a failed call when no table declares rows: true", async () => {
    serverIsDown()
    expect(await notes(withoutRows)).toEqual([])
    serverAnswers(404, { error: "not found" })
    expect(await notes(withoutRows)).toEqual([])
  })

  it("reports a server that is not running in one line", async () => {
    serverIsDown()
    const result = await notes(withRows)
    expect(result).toHaveLength(1)
    expect(result[0]).toContain("Row cache: could not reach the server")
    expect(result[0]).toContain("fetch failed")
  })

  it("reports `unavailable` only when a table declares rows: true", async () => {
    serverAnswers(200, { unavailable: true })
    const declared = await notes(withRows)
    expect(declared).toHaveLength(1)
    expect(declared[0]).toContain("pg_keyspace")
    expect(declared[0]).toContain("company")
    expect(await notes(withoutRows)).toEqual([])
  })
})
