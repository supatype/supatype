import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClient, forgetRegisteredDraftModels, registerDraftModels, type AnyDatabase } from "../src/index.js"
import { createdKeys, inCreatedOrder, readBackColumns, recordKeysFilter } from "../src/draft-create.js"
import { fetchCalls, header, jsonBody, jsonResponse, mockFetch, requestUrl, type FetchMock } from "./support/fetch-mock.js"

// A model keyed on several fields keeps drafts the same way, but a record is named by every key
// field: the client reads each one from the rows an update matches, sends them as a `record_key`
// object, reads `record_key` back from the answer, and filters the read-back on all of them. A
// partial key is never sent. These pin the requests and the refusals; the one-field paths are
// pinned in draft-update.test.ts and draft-insert.test.ts.

const BASE = "http://localhost:18473"
const COLUMNS = ["org", "seat"] as const
const ACME_3 = { org: "acme", seat: 3 }
const BETA_1 = { org: "beta", seat: 1 }
const SAVED = { version: 2, status: "draft", created_at: "2026-12-09T08:00:00Z" }

function serve(fetch: FetchMock): FetchMock {
  vi.stubGlobal("fetch", fetch)
  return fetch
}

// Untyped, as a project whose schema the test fixtures do not describe.
const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

/** The table read names the matched records, the RPCs answer `record_key`, the draft view reads rows. */
function membershipsServer(matched: readonly object[] = [ACME_3]): FetchMock {
  return mockFetch((input, init) => {
    const url = new URL(requestUrl(input))
    if (url.pathname.endsWith("/rpc/save_drafts")) {
      return Promise.resolve(jsonResponse(matched.map((record_key) => ({ record_key, ...SAVED }))))
    }
    if (url.pathname.endsWith("/rpc/create_record")) {
      return Promise.resolve(jsonResponse({ record_key: ACME_3, version: 1, status: "draft", created_at: SAVED.created_at }))
    }
    if (header(init ?? {}, "Accept-Profile") === "draft") return Promise.resolve(jsonResponse([{ ...ACME_3, role: "admin" }]))
    return Promise.resolve(jsonResponse(matched))
  })
}

describe("update on a drafts model with a composite key", () => {
  beforeEach(() => registerDraftModels({ version: 1, tables: { memberships: { primaryKeys: [...COLUMNS] } } }))
  afterEach(() => {
    forgetRegisteredDraftModels()
    vi.unstubAllGlobals()
  })

  it("reads every key column of the matched records", async () => {
    const fetch = serve(membershipsServer())
    await client().from("memberships").update({ role: "admin" }).eq("org", "acme")
    const url = new URL(fetchCalls(fetch)[0]?.url ?? "")
    expect(url.searchParams.get("select")).toBe("org,seat")
  })

  it("sends each record as a record_key object through save_drafts, never a bare value", async () => {
    const fetch = serve(membershipsServer([ACME_3, BETA_1]))
    await client().from("memberships").update({ role: "admin" }).in("org", ["acme", "beta"])
    const save = fetchCalls(fetch)[1]
    expect(save?.url).toBe(`${BASE}/rest/v1/rpc/save_drafts`)
    expect(jsonBody(save?.init ?? {})).toEqual({
      model_table: "memberships",
      record_ids: [
        { org: "acme", seat: "3" },
        { org: "beta", seat: "1" },
      ],
      data: { role: "admin" },
      publish: false,
    })
    expect(fetchCalls(fetch).map((call) => call.init.method)).not.toContain("PATCH")
  })

  it("reads the drafts back through every key column", async () => {
    const fetch = serve(membershipsServer())
    const { data, error } = await client().from("memberships").update({ role: "admin" }).eq("org", "acme").select()
    const url = new URL(fetchCalls(fetch)[2]?.url ?? "")
    expect(url.searchParams.get("or")).toBe('(and(org.eq."acme",seat.eq.3))')
    expect(url.searchParams.get("org")).toBeNull()
    expect(header(fetchCalls(fetch)[2]?.init ?? {}, "Accept-Profile")).toBe("draft")
    expect(error).toBeNull()
    expect(data).toEqual([{ ...ACME_3, role: "admin" }])
  })

  it("sends nothing when a matched row lacks part of the key", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse([{ org: "acme" }]))))
    const { data, error } = await client().from("memberships").update({ role: "admin" }).eq("org", "acme")
    expect(data).toBeNull()
    expect(error?.message).toBe("update on memberships could not read its key fields (org, seat) from the matched rows")
    expect(fetchCalls(fetch)).toHaveLength(1)
  })
})

describe("insert on a drafts model with a composite key", () => {
  beforeEach(() => registerDraftModels({ version: 1, tables: { memberships: { primaryKeys: [...COLUMNS] } } }))
  afterEach(() => {
    forgetRegisteredDraftModels()
    vi.unstubAllGlobals()
  })

  it("reads the new record back by the record_key create_record answered", async () => {
    const fetch = serve(membershipsServer())
    const { data, error } = await client().from("memberships").insert({ ...ACME_3, role: "admin" }).select()
    const url = new URL(fetchCalls(fetch)[1]?.url ?? "")
    expect(url.searchParams.get("or")).toBe('(and(org.eq."acme",seat.eq.3))')
    expect(error).toBeNull()
    expect(data).toEqual([{ ...ACME_3, role: "admin" }])
  })

  it("puts several rows back in the order they were sent, by the whole key", async () => {
    const fetch = serve(
      mockFetch((input) => {
        if (requestUrl(input).endsWith("/rpc/create_records")) {
          return Promise.resolve(jsonResponse([{ record_key: ACME_3 }, { record_key: BETA_1 }]))
        }
        return Promise.resolve(
          jsonResponse([
            { role: "b", __supatype_created_key_0: "beta", __supatype_created_key_1: 1 },
            { role: "a", __supatype_created_key_0: "acme", __supatype_created_key_1: 3 },
          ]),
        )
      }),
    )
    const { data } = await client().from("memberships").insert([{ role: "a" }, { role: "b" }]).select("role")
    const url = new URL(fetchCalls(fetch)[1]?.url ?? "")
    expect(url.searchParams.get("select")).toBe("role,__supatype_created_key_0:org,__supatype_created_key_1:seat")
    expect(data).toEqual([{ role: "a" }, { role: "b" }])
  })
})

describe("a drafts entry with no usable key", () => {
  afterEach(() => {
    forgetRegisteredDraftModels()
    vi.unstubAllGlobals()
  })

  it("refuses an insert and an update, and sends nothing", async () => {
    registerDraftModels({ version: 1, tables: { memberships: { primaryKeys: [] } } })
    const fetch = serve(membershipsServer())
    const inserted = await client().from("memberships").insert({ ...ACME_3 })
    const updated = await client().from("memberships").update({ role: "x" }).eq("org", "acme")
    const message = "the generated client names no key for memberships; regenerate it"
    expect(inserted.error?.message).toBe(message)
    expect(updated.error?.message).toBe(message)
    expect(fetchCalls(fetch)).toHaveLength(0)
  })

  it("reads primaryKeys over a primaryKey beside it", async () => {
    registerDraftModels({ version: 1, tables: { memberships: { primaryKey: "org", primaryKeys: [...COLUMNS] } } })
    const fetch = serve(membershipsServer())
    await client().from("memberships").update({ role: "x" }).eq("org", "acme")
    expect(new URL(fetchCalls(fetch)[0]?.url ?? "").searchParams.get("select")).toBe("org,seat")
  })
})

describe("the pure half of composite drafts", () => {
  it("reads record_key from create_record's answer and record_id from a one-field model's", () => {
    expect(createdKeys({ record_key: ACME_3 }, COLUMNS)).toEqual([["acme", "3"]])
    expect(createdKeys([{ record_key: ACME_3 }, { record_key: BETA_1 }], COLUMNS)).toEqual([
      ["acme", "3"],
      ["beta", "1"],
    ])
    expect(createdKeys({ record_id: "x" }, ["id"])).toEqual([["x"]])
  })

  it("refuses an answer that names a composite record by part of its key, or by record_id", () => {
    expect(createdKeys({ record_key: { org: "acme" } }, COLUMNS)).toBeNull()
    expect(createdKeys({ record_id: "acme" }, COLUMNS)).toBeNull()
    expect(createdKeys({ record_key: { org: "acme", seat: null } }, COLUMNS)).toBeNull()
  })

  it("filters the read-back on every key column, quoting what is not a whole number", () => {
    expect(recordKeysFilter(COLUMNS, [["a,b", "3"], ["c\"d", "x"]])).toBe('and(org.eq."a,b",seat.eq.3),and(org.eq."c\\"d",seat.eq."x")')
  })

  it("orders rows by the whole key and drops the ordering columns", () => {
    const rows = [
      { n: 2, __supatype_created_key_0: "beta", __supatype_created_key_1: 1 },
      { n: 1, __supatype_created_key_0: "acme", __supatype_created_key_1: 3 },
    ]
    expect(readBackColumns(null, COLUMNS, 2)).toBe("*,__supatype_created_key_0:org,__supatype_created_key_1:seat")
    expect(inCreatedOrder(rows, [["acme", "3"], ["beta", "1"]], COLUMNS)).toEqual([{ n: 1 }, { n: 2 }])
  })
})
