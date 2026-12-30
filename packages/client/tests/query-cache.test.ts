import { describe, it, expect, beforeEach, vi, afterEach } from "vitest"
import { QueryBuilder } from "../src/query.js"
import { QueryCache, buildCacheKey, identityFingerprint } from "../src/query-cache.js"
import { fetchCall, fetchCalls, header, mockFetch } from "./support/fetch-mock.js"

/** An unsigned JWT-shaped token carrying `claims`, with the payload base64url encoded. */
function jwt(claims: Record<string, unknown>): string {
  return `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`
}

describe("query-cache", () => {
  it("identityFingerprint differs for different subs", () => {
    const payloadA = btoa(JSON.stringify({ sub: "a", role: "authenticated" }))
    const payloadB = btoa(JSON.stringify({ sub: "b", role: "authenticated" }))
    const a = identityFingerprint({ Authorization: `Bearer x.${payloadA}.y` }, "user")
    const b = identityFingerprint({ Authorization: `Bearer x.${payloadB}.y` }, "user")
    expect(a).not.toBe(b)
  })

  it("identityFingerprint stable for same sub across token strings", () => {
    const payload = btoa(JSON.stringify({ sub: "user-1", role: "authenticated" }))
    const a = identityFingerprint({ Authorization: `Bearer aaa.${payload}.sig1` }, "user")
    const b = identityFingerprint({ Authorization: `Bearer bbb.${payload}.sig2` }, "user")
    expect(a).toBe(b)
  })

  it("public scope uses global fingerprint", () => {
    expect(identityFingerprint({ Authorization: "Bearer x" }, "public")).toBe("global")
  })

  it("buildCacheKey is stable", () => {
    const h = { Authorization: "Bearer x" }
    const k1 = buildCacheKey("GET", "http://localhost/rest/v1/posts", h)
    const k2 = buildCacheKey("GET", "http://localhost/rest/v1/posts", h)
    expect(k1).toBe(k2)
  })

  it("identityFingerprint differs when app_metadata.tenant differs", () => {
    const tokenA = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-a" } })
    const tokenB = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-b" } })
    const a = identityFingerprint({ Authorization: `Bearer ${tokenA}` }, "user")
    const b = identityFingerprint({ Authorization: `Bearer ${tokenB}` }, "user")
    expect(a).not.toBe(b)
  })

  it("identityFingerprint differs for custom claims with the same sub and role", () => {
    const a = identityFingerprint(
      { Authorization: `Bearer ${jwt({ sub: "user-1", role: "authenticated", org_role: "admin" })}` },
      "user",
    )
    const b = identityFingerprint(
      { Authorization: `Bearer ${jwt({ sub: "user-1", role: "authenticated", org_role: "member" })}` },
      "user",
    )
    expect(a).not.toBe(b)
  })

  it("identityFingerprint ignores payload key order, including nested objects", () => {
    const a = identityFingerprint(
      {
        Authorization: `Bearer ${jwt({
          sub: "user-1",
          role: "authenticated",
          app_metadata: { tenant: "tenant-a", plan: "pro" },
          custom: { b: 2, a: 1 },
        })}`,
      },
      "user",
    )
    const b = identityFingerprint(
      {
        Authorization: `Bearer ${jwt({
          custom: { a: 1, b: 2 },
          app_metadata: { plan: "pro", tenant: "tenant-a" },
          role: "authenticated",
          sub: "user-1",
        })}`,
      },
      "user",
    )
    expect(a).toBe(b)
  })

  it("identityFingerprint is stable across tokens differing only in exp, iat and nbf", () => {
    const a = identityFingerprint(
      {
        Authorization: `Bearer ${jwt({
          sub: "user-1",
          role: "authenticated",
          app_metadata: { tenant: "tenant-a" },
          exp: 1_700_000_000,
          iat: 1_700_000_000,
          nbf: 1_700_000_000,
        })}`,
      },
      "user",
    )
    const b = identityFingerprint(
      {
        Authorization: `Bearer ${jwt({
          sub: "user-1",
          role: "authenticated",
          app_metadata: { tenant: "tenant-a" },
          exp: 1_700_003_600,
          iat: 1_700_003_600,
          nbf: 1_700_003_600,
        })}`,
      },
      "user",
    )
    expect(a).toBe(b)
  })

  it("tenant B cannot read tenant A's stored result", () => {
    const cache = new QueryCache()
    const tokenA = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-a" } })
    const tokenB = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-b" } })
    const url = "http://localhost/rest/v1/orders"
    const keyA = buildCacheKey("GET", url, { Authorization: `Bearer ${tokenA}` })
    const keyB = buildCacheKey("GET", url, { Authorization: `Bearer ${tokenB}` })
    expect(keyA).not.toBe(keyB)
    cache.set(keyA, { data: [{ tenant: "tenant-a" }], error: null, count: 1 }, 60_000)
    expect(cache.get(keyB)).toBeNull()
    expect(cache.get(keyA)?.data).toEqual([{ tenant: "tenant-a" }])
  })

  it("QueryCache expires entries", () => {
    vi.useFakeTimers()
    const cache = new QueryCache()
    cache.set("k", { data: [{ id: 1 }], error: null, count: 1 }, 1000)
    expect(cache.get("k")?.data).toEqual([{ id: 1 }])
    vi.advanceTimersByTime(1001)
    expect(cache.get("k")).toBeNull()
    vi.useRealTimers()
  })
})

describe("QueryBuilder.cache", () => {
  const fetchMock = mockFetch()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns cached result without second fetch", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([{ id: 1 }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    )

    const cache = new QueryCache()
    const qb = new QueryBuilder<{ id: number }>(
      "http://localhost:9999",
      "/rest/v1/posts",
      { Authorization: "Bearer anon" },
      "*",
      cache,
    ).cache({ ttl: 60_000 })

    // Counted per table URL rather than across every request, because the client also fetches the
    // project's column types once so it can keep bigInt, decimal and money columns exact. That
    // request is cached per project and is not what this test is about.
    const tableCalls = (): number =>
      fetchCalls(fetchMock).filter(({ url }) => url.includes("/rest/v1/posts")).length

    const r1 = await qb
    expect(r1.data).toEqual([{ id: 1 }])
    expect(tableCalls()).toBe(1)

    const r2 = await qb
    expect(r2.data).toEqual([{ id: 1 }])
    expect(r2.meta?.cacheStatus).toBe("CLIENT")
    expect(tableCalls()).toBe(1)
  })

  it("sends X-Supatype-Cache when server: true", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Supatype-Cache-Status": "MISS",
        },
      }),
    )

    await new QueryBuilder("http://localhost:9999", "/rest/v1/posts", {}, "*")
      .cache({ ttl: 30_000, server: true })

    expect(header(fetchCall(fetchMock).init, "X-Supatype-Cache")).toBe("max-age=30")
  })

  it("sends public directive when server and public", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }),
    )

    await new QueryBuilder("http://localhost:9999", "/rest/v1/posts", {}, "*")
      .cache({ ttl: 30_000, server: true, public: true })

    expect(header(fetchCall(fetchMock).init, "X-Supatype-Cache")).toBe("max-age=30, public")
  })

  it("does not serve a cached tenant A response to tenant B", async () => {
    const tokenA = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-a" } })
    const tokenB = jwt({ sub: "user-1", role: "authenticated", app_metadata: { tenant: "tenant-b" } })
    fetchMock.mockImplementation((input, init) => {
      const auth = new Headers(init?.headers).get("Authorization")
      const rows = auth === `Bearer ${tokenA}` ? [{ tenant: "tenant-a" }] : [{ tenant: "tenant-b" }]
      return Promise.resolve(
        new Response(JSON.stringify(rows), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
    })

    const cache = new QueryCache()
    const tableCalls = (): number =>
      fetchCalls(fetchMock).filter(({ url }) => url.includes("/rest/v1/orders")).length
    const query = (token: string) =>
      new QueryBuilder<{ tenant: string }>(
        "http://localhost:9999",
        "/rest/v1/orders",
        { Authorization: `Bearer ${token}` },
        "*",
        cache,
      ).cache({ ttl: 60_000 })

    const first = await query(tokenA)
    expect(first.data).toEqual([{ tenant: "tenant-a" }])
    const second = await query(tokenB)
    expect(second.data).toEqual([{ tenant: "tenant-b" }])
    expect(tableCalls()).toBe(2)
  })
})
