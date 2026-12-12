import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, isVersionConflict, type AnyDatabase } from "../src/index.js"
import { fetchCall, header, jsonBody, jsonResponse, mockFetch, type FetchMock } from "./support/fetch-mock.js"

// `versions(table)` reads and restores a record's history through the generated `supatype.*` functions,
// each called as `POST /rest/v1/rpc/<name>` in the `supatype` profile with the model's table and the
// record's key as text.

const BASE = "http://localhost:18473"
const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

function serve(fetch: FetchMock): FetchMock {
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })
const answering = (body: unknown, status = 200) => serve(mockFetch(() => Promise.resolve(jsonResponse(body, status))))

const SUMMARY = { version: 3, label: "1.0.2", status: "published", change_summary: "Renamed", created_at: "2026-12-12T10:00:00Z", created_by: "u1" }

afterEach(() => vi.unstubAllGlobals())

describe("list", () => {
  it("calls list_versions in the supatype profile and answers the versions, newest first", async () => {
    const fetch = answering([SUMMARY, { ...SUMMARY, version: 2, label: null, change_summary: null, created_by: null }])
    const { data, error } = await client().versions("interface").list(ID)
    const call = fetchCall(fetch)
    expect(call.url).toBe(`${BASE}/rest/v1/rpc/list_versions`)
    expect(call.init.method).toBe("POST")
    expect(header(call.init, "Content-Profile")).toBe("supatype")
    expect(jsonBody(call.init)).toEqual({ model_table: "interface", record_id: ID })
    expect(error).toBeNull()
    expect(data?.map((version) => version.version)).toEqual([3, 2])
    expect(data?.[1]?.label).toBeNull()
  })

  it("sends a numeric key as text", async () => {
    const fetch = answering([])
    await client().versions("interface").list(42)
    expect(jsonBody(fetchCall(fetch).init)["record_id"]).toBe("42")
  })

  it("is an error, not an empty history, when the answer is not a list of versions", async () => {
    answering({ nope: true })
    const { data, error } = await client().versions("interface").list(ID)
    expect(data).toBeNull()
    expect(error?.message).toMatch(/versions/i)
  })
})

describe("current", () => {
  it("answers the version and label", async () => {
    const fetch = answering({ version: 3, label: "1.0.2" })
    const { data } = await client().versions("interface").current(ID)
    expect(fetchCall(fetch).url).toBe(`${BASE}/rest/v1/rpc/current_version`)
    expect(data).toEqual({ version: 3, label: "1.0.2" })
  })

  it("answers null, with no error, for a record the caller cannot see or that has no version", async () => {
    answering(null)
    const { data, error } = await client().versions("interface").current(ID)
    expect(data).toBeNull()
    expect(error).toBeNull()
  })
})

describe("get", () => {
  const DETAIL = { ...SUMMARY, data: { id: ID, name: "Order" }, children: { fields: [{ id: "f1" }], detail: null } }

  it("names a version by its number or its label, as text", async () => {
    const fetch = answering(DETAIL)
    const { data } = await client().versions("interface").get(ID, 3)
    expect(fetchCall(fetch).url).toBe(`${BASE}/rest/v1/rpc/get_version`)
    expect(jsonBody(fetchCall(fetch).init)).toEqual({ model_table: "interface", record_id: ID, version: "3" })
    expect(data?.data).toEqual({ id: ID, name: "Order" })
    expect(data?.children["detail"]).toBeNull()
    await client().versions("interface").get(ID, "1.0.2")
    expect(jsonBody(fetchCall(fetch, 1).init)["version"]).toBe("1.0.2")
  })

  it("reads a version that does not exist as the database's refusal", async () => {
    answering({ code: "02000", message: "version not found" }, 404)
    const { data, error } = await client().versions("interface").get(ID, 99)
    expect(data).toBeNull()
    expect(error?.code).toBe("02000")
  })
})

describe("diff", () => {
  const DIFF = {
    record_id: ID,
    from: "1.0.0",
    to: "1.0.1",
    fields: [{ field: "name", from: "A", to: "B" }],
    children: { fields: { added: [{ id: "f2" }], removed: [], changed: [{ key: { id: "f1" }, fields: [{ field: "name", from: "x", to: "y" }] }] } },
  }

  it("sends both versions and answers the field and child-row changes", async () => {
    const fetch = answering(DIFF)
    const { data, error } = await client().versions("interface").diff(ID, "1.0.0", "1.0.1")
    expect(jsonBody(fetchCall(fetch).init)).toEqual({ model_table: "interface", record_id: ID, from_version: "1.0.0", to_version: "1.0.1" })
    expect(error).toBeNull()
    expect(data?.fields).toEqual([{ field: "name", from: "A", to: "B" }])
    expect(data?.children["fields"]?.added).toEqual([{ id: "f2" }])
    expect(data?.children["fields"]?.changed[0]?.key).toEqual({ id: "f1" })
  })
})

describe("restore", () => {
  it("restores to a version and answers which one was restored", async () => {
    const fetch = answering({ record_id: ID, restored: 2, label: "1.0.0" })
    const { data, error } = await client().versions("interface").restore(ID, "1.0.0")
    expect(fetchCall(fetch).url).toBe(`${BASE}/rest/v1/rpc/restore_to_version`)
    expect(jsonBody(fetchCall(fetch).init)).toEqual({ model_table: "interface", record_id: ID, version: "1.0.0" })
    expect(error).toBeNull()
    expect(data).toEqual({ record_id: ID, restored: 2, label: "1.0.0" })
  })

  it("sends the version the caller read, so a stale restore is refused", async () => {
    const fetch = answering({ record_id: ID, restored: 2, label: null })
    await client().versions("interface").restore(ID, 2, { expected: 4 })
    expect(jsonBody(fetchCall(fetch).init)).toMatchObject({ version: "2", expected_version: "4" })
  })

  it("answers a stale restore as a VersionConflictError", async () => {
    const details = JSON.stringify({ code: "version_conflict", table: "interface", key: ID, expected: "1.0.0", current: "1.0.1" })
    answering({ code: "PT409", message: "version_conflict", details, hint: "Read the record again." }, 409)
    const { data, error } = await client().versions("interface").restore(ID, "1.0.0", { expected: "1.0.0" })
    expect(data).toBeNull()
    expect(isVersionConflict(error)).toBe(true)
    if (isVersionConflict(error)) {
      expect(error.expected).toBe("1.0.0")
      expect(error.current).toBe("1.0.1")
    }
  })

  it("answers a model that keeps drafts as the database's refusal", async () => {
    answering({ code: "22023", message: "restore_to_version does not apply to a model with drafts" }, 400)
    const { error } = await client().versions("post").restore(ID, 2)
    expect(error?.code).toBe("22023")
  })
})
