import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createClient,
  forgetRegisteredFieldKinds,
  forgetRegisteredModelKeys,
  registerFieldKinds,
  registerModelKeys,
  type AnyDatabase,
  type Session,
} from "../src/index.js"
import { runMutation } from "../src/bindings.js"
import { fetchCalls, header, jsonBody, jsonResponse, mockFetch, requestUrl, type FetchMock } from "./support/fetch-mock.js"
import { fakeJwt } from "./support/jwt.js"

// `increment` and `decrement` add to a row's number columns through `supatype.increment`. These pin
// the request, which filters are refused before anything is sent, what the caller gets back, and how
// the function's refusals reach the caller.

const BASE = "http://localhost:18473"
const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

/** Answers as the database does: the function with `returned`, a read of the row with `row`. */
function pointsServer(returned: unknown = { points: 9 }, row: unknown = { id: ID, points: 8, name: "ann" }): FetchMock {
  return mockFetch((input) => {
    if (requestUrl(input).endsWith("/rpc/increment")) return Promise.resolve(jsonResponse(returned))
    return Promise.resolve(jsonResponse([row]))
  })
}

function serve(fetch: FetchMock): FetchMock {
  vi.stubGlobal("fetch", fetch)
  return fetch
}

// Untyped, as a project whose schema the test fixtures do not describe.
const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

beforeEach(() => registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" } } }))
afterEach(() => {
  forgetRegisteredModelKeys()
  forgetRegisteredFieldKinds()
  vi.unstubAllGlobals()
})

describe("the request", () => {
  it("posts to the supatype function with the key as text, and asks for nothing back", async () => {
    const fetch = serve(pointsServer(null))
    const { data, error, count } = await client().from("points").increment({ points: 5 }).eq("id", ID)
    const [only] = fetchCalls(fetch)
    expect(fetchCalls(fetch)).toHaveLength(1)
    expect(only?.url).toBe(`${BASE}/rest/v1/rpc/increment`)
    expect(only?.init.method).toBe("POST")
    expect(header(only?.init ?? {}, "Content-Profile")).toBe("supatype")
    expect(jsonBody(only?.init ?? {})).toEqual({
      model_table: "points",
      record_id: ID,
      deltas: { points: 5 },
      returning: false,
    })
    expect({ data, error, count }).toEqual({ data: null, error: null, count: null })
  })

  it("sends a numeric key as its text", async () => {
    const fetch = serve(pointsServer(null))
    await client().from("points").increment({ points: 1 }).eq("id", 42)
    expect(jsonBody(fetchCalls(fetch)[0]?.init ?? {})["record_id"]).toBe("42")
  })

  it("flips every sign for a decrement", async () => {
    const fetch = serve(pointsServer(null))
    await client().from("points").decrement({ points: 5, bonus: -2 }).eq("id", ID)
    expect(jsonBody(fetchCalls(fetch)[0]?.init ?? {})["deltas"]).toEqual({ points: -5, bonus: 2 })
  })

  it("sends a bigint as a JSON number with every digit, and flips it for a decrement", async () => {
    const fetch = serve(pointsServer(null))
    await client().from("points").increment({ points: 9007199254740993n }).eq("id", ID)
    await client().from("points").decrement({ points: 9007199254740993n }).eq("id", ID)
    const [up, down] = fetchCalls(fetch)
    expect(up?.init.body).toContain('"deltas":{"points":9007199254740993}')
    expect(down?.init.body).toContain('"deltas":{"points":-9007199254740993}')
  })
})

/** What a refused call resolves to, as far as these tests read it. */
type Refused = { data: unknown; error: { message: string } | null }

describe("a call that cannot name one row by key", () => {
  const refusals: Array<[string, (table: ReturnType<ReturnType<typeof client>["from"]>) => PromiseLike<Refused>, RegExp]> = [
    ["no filter", (t) => t.increment({ points: 1 }), /needs a filter/],
    ["a second filter", (t) => t.increment({ points: 1 }).eq("id", ID).eq("name", "ann"), /exactly one filter/],
    ["another operator", (t) => t.increment({ points: 1 }).gt("id", 1), /not another operator/],
    ["an in list", (t) => t.decrement({ points: 1 }).in("id", [1, 2]), /not another operator/],
    ["another column", (t) => t.increment({ points: 1 }).eq("name", "ann"), /primary key.*"id", not "name"/],
    ["a NaN amount", (t) => t.increment({ points: Number.NaN }).eq("id", ID), /finite/],
    ["an Infinity amount", (t) => t.increment({ points: Number.POSITIVE_INFINITY }).eq("id", ID), /finite/],
    ["a -Infinity amount", (t) => t.decrement({ points: Number.NEGATIVE_INFINITY }).eq("id", ID), /finite/],
    // @ts-expect-error an amount is a number or bigint
    ["a string amount", (t) => t.increment({ points: "5" }).eq("id", ID), /number or bigint/],
    // @ts-expect-error an amount is a number or bigint
    ["a null amount", (t) => t.increment({ points: null }).eq("id", ID), /number or bigint/],
    ["no amounts", (t) => t.increment({}).eq("id", ID), /at least one/],
  ]

  it.each(refusals)("is refused before anything is sent: %s", async (_name, call, message) => {
    const fetch = serve(pointsServer())
    const { data, error } = await call(client().from("points"))
    expect(data).toBeNull()
    expect(error?.message).toMatch(message)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("is refused for a table the client was not told the key of, naming how to fix it", async () => {
    const fetch = serve(pointsServer())
    const { error } = await client().from("orders").increment({ total: 1 }).eq("id", ID)
    expect(error?.message).toMatch(/does not have it/)
    expect(error?.message).toMatch(/supatype push or supatype generate/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("is refused for a client built before any model keys were registered", async () => {
    forgetRegisteredModelKeys()
    const fetch = serve(pointsServer())
    const { error } = await client().from("points").increment({ points: 1 }).eq("id", ID)
    expect(error?.message).toMatch(/supatype push or supatype generate/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("makes one call to the function and one read when select() asks for the row", async () => {
    const fetch = serve(pointsServer())
    const one = await client().from("points").increment({ points: 1 }).eq("id", ID).select("points")
    expect(one.error).toBeNull()
    expect(fetchCalls(fetch)).toHaveLength(2)
  })
})

describe("select()", () => {
  it("asks for the new values, reads the row by key, and lays the function's values over it", async () => {
    const fetch = serve(pointsServer({ points: 9 }, { id: ID, points: 8, name: "ann" }))
    const { data, error, count } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("id, points, name")
    const [call, read] = fetchCalls(fetch)
    expect(jsonBody(call?.init ?? {})["returning"]).toBe(true)
    const url = new URL(read?.url ?? "")
    expect(read?.init.method).toBe("GET")
    expect(url.pathname).toBe("/rest/v1/points")
    expect(url.searchParams.get("id")).toBe(`eq.${ID}`)
    expect(url.searchParams.get("select")).toBe("id, points, name")
    expect(error).toBeNull()
    expect(data).toEqual([{ id: ID, points: 9, name: "ann" }])
    expect(count).toBe(1)
  })

  it("does not add a column the select left out", async () => {
    serve(pointsServer({ points: 9 }, { id: ID }))
    const { data } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("id")
    expect(data).toEqual([{ id: ID }])
  })

  it("keeps the digits of a bigint column the function returned", async () => {
    registerFieldKinds({ version: 1, tables: { points: { points: "bigint" } } })
    serve(
      mockFetch((input) =>
        Promise.resolve(
          requestUrl(input).endsWith("/rpc/increment")
            ? new Response('{"points":9007199254740993}', { status: 200, headers: { "Content-Type": "application/json" } })
            : new Response(`[{"id":"${ID}","points":9007199254740990}]`, { status: 200, headers: { "Content-Type": "application/json" } }),
        ),
      ),
    )
    const { data } = await client().from("points").increment({ points: 3n }).eq("id", ID).select("id, points")
    expect(data).toEqual([{ id: ID, points: 9007199254740993n }])
  })

  it("puts the function's value under the alias a column is selected as", async () => {
    serve(pointsServer({ points: 9 }, { score: 8 }))
    const { data } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("score:points")
    expect(data).toEqual([{ score: 9 }])
  })

  it("leaves a cast column as the read returned it", async () => {
    serve(pointsServer({ points: 9 }, { points: "8" }))
    const { data } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("points::text")
    expect(data).toEqual([{ points: "8" }])
  })

  it("leaves an embed aliased to a counted column's name as the read returned it", async () => {
    const log = [{ id: 1 }]
    serve(pointsServer({ points: 9 }, { id: ID, points: log }))
    const embedded = await client().from("points").increment({ points: 1 }).eq("id", ID).select("id, points:point_log(*)")
    expect(embedded.data).toEqual([{ id: ID, points: log }])
    const withStar = await client().from("points").increment({ points: 1 }).eq("id", ID).select("*, points:point_log!fk(id)")
    expect(withStar.data).toEqual([{ id: ID, points: log }])
  })

  it("resolves single() to the row", async () => {
    serve(pointsServer({ points: 9 }, { points: 8 }))
    const { data, error, count } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("points").single()
    expect(error).toBeNull()
    expect(data).toEqual({ points: 9 })
    expect(count).toBe(1)
  })

  // The read is a GET, which a failure would retry for seconds: these tests are about the answer, not the retry.
  const unretried = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key", retry: false })

  /** How the read after a successful add goes wrong: the add itself always answers { points: 9 }. */
  const failedReads: Array<[string, () => Promise<Response>]> = [
    ["is refused", () => Promise.resolve(jsonResponse({ code: "42501", message: "denied" }, 403))],
    ["fails with a server error", () => Promise.resolve(jsonResponse({ message: "boom" }, 500))],
    ["throws", () => Promise.reject(new TypeError("network down"))],
    ["returns no rows", () => Promise.resolve(jsonResponse([]))],
  ]

  function serveFailedRead(read: () => Promise<Response>): FetchMock {
    return serve(mockFetch((input) => (requestUrl(input).endsWith("/rpc/increment") ? Promise.resolve(jsonResponse({ points: 9 })) : read())))
  }

  describe.each(failedReads)("when the read after the add %s", (_name, read) => {
    it("still answers success with the values the function returned, as a one-row array", async () => {
      serveFailedRead(read)
      const { data, error, count } = await unretried().from("points").increment({ points: 1 }).eq("id", ID).select("points")
      expect(error).toBeNull()
      expect(data).toEqual([{ points: 9 }])
      expect(count).toBe(1)
    })

    it("answers single() with that object", async () => {
      serveFailedRead(read)
      const { data, error } = await unretried().from("points").increment({ points: 1 }).eq("id", ID).select("points").single()
      expect(error).toBeNull()
      expect(data).toEqual({ points: 9 })
    })

    it("answers maybeSingle() with that object", async () => {
      serveFailedRead(read)
      const { data, error } = await unretried().from("points").decrement({ points: 1 }).eq("id", ID).select("points").maybeSingle()
      expect(error).toBeNull()
      expect(data).toEqual({ points: 9 })
    })
  })

  it("refuses single() without select(), sending nothing", async () => {
    const fetch = serve(pointsServer())
    // @ts-expect-error single() exists only after select()
    const { error } = await client().from("points").increment({ points: 1 }).eq("id", ID).single()
    expect(error?.message).toMatch(/select\(\) before single\(\)/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("what the function refuses", () => {
  const refusals: Array<[string, string, number, string]> = [
    ["22023", "model posts has drafts, so its numbers change through a draft", 400, "has drafts"],
    ["22023", "points is not a number column of points", 400, "not a number column"],
    ["22023", "increment needs a number for points", 400, "needs a number"],
    ["02000", `no such record ${ID} in points`, 404, "no such record"],
    ["42501", `not permitted to change ${ID} in points`, 403, "not permitted to change"],
    ["42501", "not permitted to read points of points", 403, "not permitted to read"],
    ["22003", "integer out of range", 400, "out of range"],
  ]

  it.each(refusals)("surfaces %s with its message (%s)", async (code, message, status, fragment) => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse({ code, message, details: null, hint: null }, status))))
    const { data, error } = await client().from("points").increment({ points: 1 }).eq("id", ID).select("points")
    expect(data).toBeNull()
    expect(error).toMatchObject({ code, status })
    expect(error?.message).toContain(fragment)
    expect(fetchCalls(fetch)).toHaveLength(1)
  })

  it("surfaces the message of a 422 from a before hook or a validator", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ message: "points has a validator, so it cannot be incremented" }, 422))))
    const { error } = await client().from("points").increment({ points: 1 }).eq("id", ID)
    expect(error).toMatchObject({ status: 422, message: "points has a validator, so it cannot be incremented" })
  })

  it("says the engine does not have increment yet when the function is not found", async () => {
    serve(
      mockFetch(() =>
        Promise.resolve(jsonResponse({ code: "PGRST202", message: "Could not find the function supatype.increment", details: null, hint: null }, 404)),
      ),
    )
    const { error } = await client().from("points").increment({ points: 1 }).eq("id", ID)
    expect(error?.message).toBe("This project's engine does not have increment yet. Update the Supatype engine, then run supatype push.")
    expect(error).toMatchObject({ status: 404, code: "PGRST202" })
  })

  it("leaves another 404 as the server said it", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ message: "not here" }, 404))))
    const { error } = await client().from("points").increment({ points: 1 }).eq("id", ID)
    expect(error).toMatchObject({ status: 404, message: "not here" })
  })
})

describe("the resend after a 401", () => {
  const NOW = Math.floor(Date.now() / 1000)
  const STALE = fakeJwt({ role: "authenticated", sub: "user-1", exp: NOW + 3600, n: 1 })
  const FRESH = fakeJwt({ role: "authenticated", sub: "user-1", exp: NOW + 7200, n: 2 })
  const SESSION: Session = {
    accessToken: STALE,
    tokenType: "bearer",
    expiresIn: 3600,
    expiresAt: NOW + 3600,
    refreshToken: "rt-1",
    user: { id: "user-1", appMetadata: {}, userMetadata: {}, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
  }
  const RAW_USER = { id: "user-1", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }

  it("refreshes an expired token and sends the increment again with the new one", async () => {
    const fetch = serve(
      mockFetch((input, init) => {
        if (requestUrl(input).includes("/auth/v1/token")) {
          return Promise.resolve(
            jsonResponse({ access_token: FRESH, refresh_token: "rt-2", token_type: "bearer", expires_in: 3600, user: RAW_USER }),
          )
        }
        const fresh = header(init ?? {}, "Authorization") === `Bearer ${FRESH}`
        return Promise.resolve(fresh ? jsonResponse(null) : jsonResponse({ code: "PGRST303", message: "JWT expired" }, 401))
      }),
    )
    const signedIn = createClient<AnyDatabase>({
      url: BASE,
      anonKey: "anon-key",
      auth: { persistSession: false, autoRefreshToken: false },
      initialSession: SESSION,
    })
    const { error } = await signedIn.from("points").increment({ points: 1 }).eq("id", ID)
    const sent = fetchCalls(fetch).filter(({ url }) => url.endsWith("/rpc/increment"))
    expect(error).toBeNull()
    expect(sent.map(({ init }) => header(init, "Authorization"))).toEqual([`Bearer ${STALE}`, `Bearer ${FRESH}`])
  })
})

describe("the framework bindings, which write through runMutation", () => {
  it("passes increment and decrement through with the filter and select", async () => {
    const fetch = serve(pointsServer({ points: 9 }, { points: 8 }))
    const up = await runMutation(client(), "points", "increment", { points: 5 }, { filter: { id: ID }, select: "points" })
    const down = await runMutation(client(), "points", "decrement", { points: 5 }, { filter: { id: ID } })
    const calls = fetchCalls(fetch)
    expect(jsonBody(calls[0]?.init ?? {})).toMatchObject({ deltas: { points: 5 }, returning: true })
    expect(jsonBody(calls[2]?.init ?? {})).toMatchObject({ deltas: { points: -5 }, returning: false })
    expect(up.data).toEqual([{ points: 9 }])
    expect(down.data).toBeNull()
  })

  it("refuses amounts that are not an object of numbers, sending nothing", async () => {
    const fetch = serve(pointsServer())
    for (const data of [undefined, [{ points: 1 }], { points: "5" }]) {
      const { error } = await runMutation(client(), "points", "increment", data, { filter: { id: ID } })
      expect(error?.message).toMatch(/needs one object of a number/)
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})
