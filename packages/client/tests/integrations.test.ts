import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as main from "../src/index.js"
import { IntegrationError, integrationFetch, integrationFetchMatching, resetIntegrationCache, type IntegrationContext } from "../src/integrations.js"

const CTX: IntegrationContext = { url: "http://api.test/", serviceRoleKey: "service-role-example" }
const HANDOUT = "http://api.test/integrations/v1/connections/acme/key"
const KEY = "outside-key-example"

interface Call {
  readonly url: string
  readonly init: RequestInit
}

type Responder = (call: Call, n: number) => Response

/** Stub fetch: hand-out calls go to `handout`, every other call to `outside`. Returns the calls seen. */
function stubFetch(handout: Responder, outside: Responder): { handouts: Call[]; outsides: Call[] } {
  const seen = { handouts: [] as Call[], outsides: [] as Call[] }
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const call = { url, init }
    if (url === HANDOUT) {
      seen.handouts.push(call)
      return handout(call, seen.handouts.length)
    }
    seen.outsides.push(call)
    return outside(call, seen.outsides.length)
  })
  return seen
}

/** The tenant a hand-out request body names. */
function tenantOf(body: RequestInit["body"]): string {
  const parsed: unknown = JSON.parse(String(body))
  if (typeof parsed === "object" && parsed !== null && "tenant" in parsed && typeof parsed.tenant === "string") return parsed.tenant
  throw new Error("hand-out body has no tenant")
}

function handedOut(key = KEY, over: Record<string, unknown> = {}): Response {
  return Response.json({
    key,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    baseUrl: "https://workspace.example.test/api",
    header: { name: "X-Token", value: key },
    budget: null,
    ...over,
  })
}

const ok = (): Response => new Response("{}", { status: 200 })

beforeEach(() => {
  resetIntegrationCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("integrationFetch", () => {
  it("asks for the key with the service role and calls the service with it", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    const res = await integrationFetch(CTX, "acme", "workspace", "/items?limit=2", { method: "POST", body: "{}" })
    expect(res.status).toBe(200)
    const [handout] = seen.handouts
    expect(handout?.init.method).toBe("POST")
    expect(JSON.parse(String(handout?.init.body))).toEqual({ tenant: "workspace" })
    const headers = new Headers(handout?.init.headers)
    expect(headers.get("authorization")).toBe("Bearer service-role-example")
    const [call] = seen.outsides
    expect(call?.url).toBe("https://workspace.example.test/api/items?limit=2")
    expect(new Headers(call?.init.headers).get("x-token")).toBe(KEY)
    expect(call?.init.method).toBe("POST")
  })

  it("keeps a caller's own headers and replaces one of the key header's name", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    await integrationFetch(CTX, "acme", "workspace", "x", { headers: { "x-token": "caller", accept: "application/json" } })
    const headers = new Headers(seen.outsides[0]?.init.headers)
    expect(headers.get("x-token")).toBe(KEY)
    expect(headers.get("accept")).toBe("application/json")
    expect(seen.outsides[0]?.url).toBe("https://workspace.example.test/api/x")
  })

  it("keeps the key until shortly before it expires, then asks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
    const seen = stubFetch(() => handedOut(KEY, { expiresAt }), ok)
    await integrationFetch(CTX, "acme", "workspace", "/a")
    await integrationFetch(CTX, "acme", "workspace", "/b")
    expect(seen.handouts).toHaveLength(1)
    vi.setSystemTime(Date.now() + 9 * 60_000 + 30_000)
    await integrationFetch(CTX, "acme", "workspace", "/c")
    expect(seen.handouts).toHaveLength(2)
  })

  it("keeps a key with no expiry for a few minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const seen = stubFetch(() => handedOut(KEY, { expiresAt: null }), ok)
    await integrationFetch(CTX, "acme", "workspace", "/a")
    vi.setSystemTime(Date.now() + 4 * 60_000)
    await integrationFetch(CTX, "acme", "workspace", "/a")
    expect(seen.handouts).toHaveLength(1)
    vi.setSystemTime(Date.now() + 2 * 60_000)
    await integrationFetch(CTX, "acme", "workspace", "/a")
    expect(seen.handouts).toHaveLength(2)
  })

  it("keeps one key per tenant", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    await integrationFetch(CTX, "acme", "one", "/a")
    await integrationFetch(CTX, "acme", "two", "/a")
    const tenants = seen.handouts.map((c) => tenantOf(c.init.body))
    expect(tenants).toEqual(["one", "two"])
  })

  it("asks once when several calls start together", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    await Promise.all([1, 2, 3].map((n) => integrationFetch(CTX, "acme", "workspace", `/${n}`)))
    expect(seen.handouts).toHaveLength(1)
    expect(seen.outsides).toHaveLength(3)
  })

  it("retries once with a fresh key when the service answers 401", async () => {
    const seen = stubFetch(
      (_c, n) => handedOut(`key-${n}`),
      (_c, n) => new Response("{}", { status: n === 1 ? 401 : 200 }),
    )
    const res = await integrationFetch(CTX, "acme", "workspace", "/a", { method: "POST", body: "payload" })
    expect(res.status).toBe(200)
    expect(seen.handouts).toHaveLength(2)
    expect(seen.outsides.map((c) => new Headers(c.init.headers).get("x-token"))).toEqual(["key-1", "key-2"])
    expect(seen.outsides.map((c) => c.init.body)).toEqual(["payload", "payload"])
  })

  it("returns the second 401 and does not try a third time", async () => {
    const seen = stubFetch(() => handedOut(), () => new Response("no", { status: 401 }))
    const res = await integrationFetch(CTX, "acme", "workspace", "/a")
    expect(res.status).toBe(401)
    expect(seen.outsides).toHaveLength(2)
    expect(seen.handouts).toHaveLength(2)
  })

  it("does not resend a streamed body after a 401", async () => {
    const seen = stubFetch(() => handedOut(), () => new Response("no", { status: 401 }))
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.close() })
    const res = await integrationFetch(CTX, "acme", "workspace", "/a", { method: "POST", body, duplex: "half" } as RequestInit)
    expect(res.status).toBe(401)
    expect(seen.outsides).toHaveLength(1)
  })

  it("passes other statuses through without a retry", async () => {
    const seen = stubFetch(() => handedOut(), () => new Response("gone", { status: 404 }))
    const res = await integrationFetch(CTX, "acme", "workspace", "/a")
    expect(res.status).toBe(404)
    expect(seen.outsides).toHaveLength(1)
  })

  it("never sends the key to a host the path names", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    for (const path of ["https://evil.test/x", "//evil.test/x", "javascript:alert(1)"]) {
      await expect(integrationFetch(CTX, "acme", "workspace", path)).rejects.toMatchObject({ code: "INTEGRATION_PATH" })
    }
    expect(seen.outsides).toHaveLength(0)
  })
})

describe("pacing", () => {
  it("waits when the hand-out says the budget is spent", async () => {
    vi.useFakeTimers()
    const budget = { remaining: 0, updatedAt: new Date().toISOString() }
    const seen = stubFetch(() => handedOut(KEY, { budget }), ok)
    const done = integrationFetch(CTX, "acme", "workspace", "/a").then(() => "sent")
    await vi.advanceTimersByTimeAsync(900)
    expect(seen.handouts).toHaveLength(1)
    expect(seen.outsides).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(await done).toBe("sent")
    expect(seen.outsides).toHaveLength(1)
  })

  it("does not wait when budget is left", async () => {
    vi.useFakeTimers()
    const seen = stubFetch(() => handedOut(KEY, { budget: { remaining: 5, updatedAt: new Date().toISOString() } }), ok)
    await integrationFetch(CTX, "acme", "workspace", "/a")
    await integrationFetch(CTX, "acme", "workspace", "/b")
    expect(seen.outsides).toHaveLength(2)
  })

  it("holds the next call back for a Retry-After after a 429", async () => {
    vi.useFakeTimers()
    const seen = stubFetch(
      () => handedOut(),
      (_c, n) => new Response("{}", { status: n === 1 ? 429 : 200, headers: n === 1 ? { "retry-after": "2" } : {} }),
    )
    expect((await integrationFetch(CTX, "acme", "workspace", "/a")).status).toBe(429)
    const next = integrationFetch(CTX, "acme", "workspace", "/b")
    await vi.advanceTimersByTimeAsync(1_500)
    expect(seen.outsides).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(600)
    expect((await next).status).toBe(200)
    expect(seen.outsides).toHaveLength(2)
  })

  it("stops waiting when the caller aborts", async () => {
    vi.useFakeTimers()
    stubFetch(() => handedOut(), () => new Response("{}", { status: 429, headers: { "retry-after": "30" } }))
    await integrationFetch(CTX, "acme", "workspace", "/a")
    const abort = new AbortController()
    const waiting = integrationFetch(CTX, "acme", "workspace", "/b", { signal: abort.signal })
    const caught = waiting.catch((e: unknown) => e)
    abort.abort(new Error("stop"))
    expect(await caught).toEqual(new Error("stop"))
  })
})

describe("hand-out failures", () => {
  it("needs the service role key", async () => {
    const seen = stubFetch(() => handedOut(), ok)
    await expect(integrationFetch({ url: CTX.url }, "acme", "workspace", "/a")).rejects.toMatchObject({ code: "INTEGRATION_SERVICE_ROLE_MISSING" })
    await expect(integrationFetch({ url: CTX.url, serviceRoleKey: "" }, "acme", "workspace", "/a")).rejects.toBeInstanceOf(IntegrationError)
    expect(seen.handouts).toHaveLength(0)
  })

  it.each([
    [404, "no_connection"],
    [409, "needs_reauth"],
    [503, "encryption_key_missing"],
  ])("raises an IntegrationError for a %i %s answer", async (status, code) => {
    const seen = stubFetch(() => Response.json({ code, message: `text with ${KEY}` }, { status }), ok)
    const err = await integrationFetch(CTX, "acme", "workspace", "/a").catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IntegrationError)
    expect(err).toBeInstanceOf(main.SupatypeError)
    expect(err).toMatchObject({ status, code: `INTEGRATION_${code.toUpperCase()}`, name: "IntegrationError" })
    if (!(err instanceof Error)) throw new Error("expected an Error")
    expect(err.message).not.toContain(KEY)
    expect(seen.outsides).toHaveLength(0)
  })

  it("does not cache a failed hand-out", async () => {
    const seen = stubFetch((_c, n) => (n === 1 ? Response.json({ code: "renewal_failed" }, { status: 503 }) : handedOut()), ok)
    await expect(integrationFetch(CTX, "acme", "workspace", "/a")).rejects.toBeInstanceOf(IntegrationError)
    expect((await integrationFetch(CTX, "acme", "workspace", "/a")).status).toBe(200)
    expect(seen.handouts).toHaveLength(2)
  })

  it("handles an answer that is not JSON and one with the wrong shape", async () => {
    stubFetch(() => new Response("<html>", { status: 502 }), ok)
    await expect(integrationFetch(CTX, "acme", "workspace", "/a")).rejects.toMatchObject({ code: "INTEGRATION_UNKNOWN", status: 502 })
    stubFetch(() => Response.json({ key: "x" }), ok)
    await expect(integrationFetch(CTX, "acme", "workspace", "/a")).rejects.toMatchObject({ code: "INTEGRATION_BAD_HANDOUT" })
  })

  it("lets a network failure of the hand-out reach the caller", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network down")
    })
    await expect(integrationFetch(CTX, "acme", "workspace", "/a")).rejects.toThrow("network down")
  })
})

describe("integrationFetchMatching", () => {
  const MATCH = { account_id: "123" }

  /** A hand-out that answers a `{ match }` body with its tenant and a `{ tenant }` body for that tenant. */
  function matchingHandout(tenant = "workspace-a"): Responder {
    return ({ init }) => {
      const body: unknown = JSON.parse(String(init.body))
      if (typeof body === "object" && body !== null && "match" in body) return handedOut(KEY, { tenant })
      return handedOut(KEY)
    }
  }

  it("asks the hand-out with the match, reads the tenant from the answer and calls with the key", async () => {
    const seen = stubFetch(matchingHandout(), ok)
    const res = await integrationFetchMatching(CTX, "acme", MATCH, "/items", { method: "POST", body: "{}" })
    expect(res.status).toBe(200)
    expect(JSON.parse(String(seen.handouts[0]?.init.body))).toEqual({ match: MATCH })
    expect(new Headers(seen.outsides[0]?.init.headers).get("x-token")).toBe(KEY)
    expect(seen.outsides[0]?.url).toBe("https://workspace.example.test/api/items")
  })

  it("keeps the key under the resolved tenant, so a call by that tenant reuses it", async () => {
    const seen = stubFetch(matchingHandout("workspace-a"), ok)
    await integrationFetchMatching(CTX, "acme", MATCH, "/a")
    await integrationFetch(CTX, "acme", "workspace-a", "/b")
    expect(seen.handouts).toHaveLength(1)
    expect(seen.outsides).toHaveLength(2)
  })

  it("skips resolving the next time the same match comes, whatever order its keys are in", async () => {
    const seen = stubFetch(matchingHandout(), ok)
    await integrationFetchMatching(CTX, "acme", { a: "1", b: "2" }, "/a")
    await integrationFetchMatching(CTX, "acme", { b: "2", a: "1" }, "/b")
    expect(seen.handouts).toHaveLength(1)
  })

  it("asks once when calls with the same match run together", async () => {
    const seen = stubFetch(matchingHandout(), ok)
    await Promise.all([integrationFetchMatching(CTX, "acme", MATCH, "/a"), integrationFetchMatching(CTX, "acme", MATCH, "/b")])
    expect(seen.handouts).toHaveLength(1)
  })

  it("sends a 401 once more with a fresh key asked for by the tenant it resolved", async () => {
    let n = 0
    const seen = stubFetch(
      (call) => {
        const body: unknown = JSON.parse(String(call.init.body))
        n += 1
        const key = `key-${n}`
        return typeof body === "object" && body !== null && "match" in body ? handedOut(key, { tenant: "workspace-a" }) : handedOut(key)
      },
      (_c, count) => new Response("{}", { status: count === 1 ? 401 : 200 }),
    )
    const res = await integrationFetchMatching(CTX, "acme", MATCH, "/a")
    expect(res.status).toBe(200)
    expect(seen.handouts.map((call) => JSON.parse(String(call.init.body)))).toEqual([{ match: MATCH }, { tenant: "workspace-a" }])
    expect(new Headers(seen.outsides[1]?.init.headers).get("x-token")).toBe("key-2")
  })

  it("raises an IntegrationError for no match or an ambiguous one, and does not remember the failure", async () => {
    const seen = stubFetch((_c, n) => (n === 1 ? Response.json({ code: "ambiguous_match" }, { status: 409 }) : handedOut(KEY, { tenant: "workspace-a" })), ok)
    await expect(integrationFetchMatching(CTX, "acme", MATCH, "/a")).rejects.toMatchObject({ status: 409, code: "INTEGRATION_AMBIGUOUS_MATCH" })
    expect((await integrationFetchMatching(CTX, "acme", MATCH, "/a")).status).toBe(200)
    expect(seen.handouts).toHaveLength(2)
  })

  it("raises an IntegrationError when the answer names no tenant", async () => {
    stubFetch(() => handedOut(), ok)
    await expect(integrationFetchMatching(CTX, "acme", MATCH, "/a")).rejects.toMatchObject({ code: "INTEGRATION_BAD_HANDOUT" })
  })

  it("forgets the match when its tenant has no connection any more, so the next call resolves again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let gone = false
    const seen = stubFetch((call) => {
      const body: unknown = JSON.parse(String(call.init.body))
      if (typeof body === "object" && body !== null && "match" in body) return handedOut(KEY, { tenant: "workspace-a" })
      return gone ? Response.json({ code: "no_connection" }, { status: 404 }) : handedOut(KEY)
    }, ok)
    await integrationFetchMatching(CTX, "acme", MATCH, "/a")
    vi.setSystemTime(Date.now() + 2 * 3_600_000)
    gone = true
    await expect(integrationFetchMatching(CTX, "acme", MATCH, "/a")).rejects.toMatchObject({ status: 404 })
    gone = false
    await integrationFetchMatching(CTX, "acme", MATCH, "/a")
    expect(seen.handouts.map((call) => JSON.parse(String(call.init.body)))).toEqual([{ match: MATCH }, { tenant: "workspace-a" }, { match: MATCH }])
  })
})

describe("the ./integrations entry point", () => {
  it("is kept off the main entry and mapped in package.json", () => {
    expect(main).not.toHaveProperty("integrationFetch")
    expect(main).not.toHaveProperty("integrationFetchMatching")
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    expect(pkg).toHaveProperty(["exports", "./integrations"], { types: "./dist/integrations.d.ts", import: "./dist/integrations.js" })
  })
})
