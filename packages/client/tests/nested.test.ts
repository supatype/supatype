import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, isVersionConflict, NestedWriteError, VersionConflictError, type AnyDatabase } from "../src/index.js"
import { fetchCall, fetchCalls, header, jsonBody, jsonResponse, mockFetch, type FetchMock } from "./support/fetch-mock.js"

// `nested(table)` writes a parent and its child rows in one request to `/nested/v1/{table}`. These pin
// the request body, the three version fields, the answer, and how the route's refusals reach the caller.

const BASE = "http://localhost:18473"
const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

function serve(fetch: FetchMock): FetchMock {
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

const ANSWER = {
  record: { id: ID, name: "Order" },
  children: { fields: { created: [{ id: "f1", name: "id" }], updated: [], deleted: [] } },
}

afterEach(() => vi.unstubAllGlobals())

describe("create", () => {
  it("posts the record and its child lists to the nested route", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    const { data, error } = await client()
      .nested("interface")
      .create({ record: { name: "Order" }, children: { fields: { create: [{ name: "id", type: "uuid" }] } } })
    const call = fetchCall(fetch)
    expect(call.url).toBe(`${BASE}/nested/v1/interface`)
    expect(call.init.method).toBe("POST")
    expect(header(call.init, "apikey")).toBe("anon-key")
    expect(jsonBody(call.init)).toEqual({
      op: "create",
      record: { name: "Order" },
      children: { fields: { create: [{ name: "id", type: "uuid" }] } },
    })
    expect(error).toBeNull()
    expect(data?.record).toEqual({ id: ID, name: "Order" })
    expect(data?.children["fields"]?.created).toEqual([{ id: "f1", name: "id" }])
  })

  it("sends bump, summary and expected as the route's body fields", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client()
      .nested("interface")
      .create({
        record: { name: "Order" },
        children: { fields: { create: [{ name: "id" }] } },
        version: { bump: "minor", summary: "Added the id field", expected: "1.0.1" },
      })
    expect(jsonBody(fetchCall(fetch).init)).toMatchObject({
      version_bump: "minor",
      change_summary: "Added the id field",
      expected_version: "1.0.1",
    })
  })

  it("sends an integer expected version as text", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } }, version: { expected: 7 } })
    expect(jsonBody(fetchCall(fetch).init)["expected_version"]).toBe("7")
  })

  it("leaves the version fields out when none is given", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } } })
    const body = jsonBody(fetchCall(fetch).init)
    expect(Object.keys(body).sort()).toEqual(["children", "op", "record"])
  })

  it("sends a has-one child as a list of one", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client().nested("entity").create({ record: {}, children: { detail: { create: { name: "x" } } } })
    expect(jsonBody(fetchCall(fetch).init)["children"]).toEqual({ detail: { create: [{ name: "x" }] } })
  })
})

describe("update", () => {
  it("names the row by key and sends only the lists given", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client()
      .nested("interface")
      .update({ id: ID }, { record: { name: "Renamed" }, children: { fields: { update: [{ id: "f1", name: "a" }], delete: [{ id: "f2" }] } } })
    expect(jsonBody(fetchCall(fetch).init)).toEqual({
      op: "update",
      key: { id: ID },
      record: { name: "Renamed" },
      children: { fields: { update: [{ id: "f1", name: "a" }], delete: [{ id: "f2" }] } },
    })
  })

  it("sends an empty record when only children changed", async () => {
    const fetch = serve(mockFetch(() => Promise.resolve(jsonResponse(ANSWER))))
    await client().nested("interface").update({ id: ID }, { children: { fields: { delete: [{ id: "f2" }] } } })
    expect(jsonBody(fetchCall(fetch).init)["record"]).toEqual({})
  })

  it("answers a null record when no parent field changed", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ children: { fields: { created: [], updated: [], deleted: [{ id: "f2" }] } } }))))
    const { data } = await client().nested("interface").update({ id: ID }, { children: { fields: { delete: [{ id: "f2" }] } } })
    expect(data?.record).toBeNull()
    expect(data?.children["fields"]?.deleted).toEqual([{ id: "f2" }])
  })
})

describe("refusals", () => {
  it("reads a 409 version_conflict body as a VersionConflictError", async () => {
    serve(
      mockFetch(() =>
        Promise.resolve(
          jsonResponse(
            { code: "version_conflict", message: "The record changed since it was read.", expected_version: "1.0.1", current_version: "1.0.2" },
            409,
          ),
        ),
      ),
    )
    const { data, error } = await client().nested("interface").update({ id: ID }, { children: { fields: { create: [{}] } }, version: { expected: "1.0.1" } })
    expect(data).toBeNull()
    expect(isVersionConflict(error)).toBe(true)
    expect(error).toBeInstanceOf(VersionConflictError)
    if (isVersionConflict(error)) {
      expect(error.expected).toBe("1.0.1")
      expect(error.current).toBe("1.0.2")
      expect(error.status).toBe(409)
      expect(error.code).toBe("version_conflict")
    }
  })

  it("keeps the failing row's path on a rule refusal", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ error: "validation_failed", path: "fields.create[1]", field: "name", message: "Name is required" }, 422))))
    const { error } = await client().nested("interface").create({ record: {}, children: { fields: { create: [{}, {}] } } })
    expect(error).toBeInstanceOf(NestedWriteError)
    if (error instanceof NestedWriteError) {
      expect(error.path).toBe("fields.create[1]")
      expect(error.row).toEqual({ relation: "fields", op: "create", index: 1 })
      expect(error.field).toBe("name")
      expect(error.message).toBe("Name is required")
      expect(error.status).toBe(422)
    }
  })

  it("answers an error with no row when the path names none", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ error: "sign_in_required", message: "Sign in to write this record" }, 401))))
    const { error } = await client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } } })
    expect(error?.code).toBe("sign_in_required")
    expect(error instanceof NestedWriteError && error.row).toBe(null)
  })

  it("answers a failed request as an error result, sending nothing twice", async () => {
    const fetch = serve(mockFetch(() => Promise.reject(new Error("offline"))))
    const { data, error } = await client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } } })
    expect(data).toBeNull()
    expect(error?.message).toBe("offline")
    expect(fetchCalls(fetch)).toHaveLength(1)
  })
})

describe("refusals the write rules make", () => {
  it.each([["immutable_column", 403], ["inherit_mismatch", 403], ["not_versioned", 400]])("names the column of %s as the error's field", async (code, status) => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ code, message: "m", column: "organization_id" }, status))))
    const { error } = await client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } } })
    expect(error?.code).toBe(code)
    expect(error?.field).toBe("organization_id")
    expect(error?.status).toBe(status)
  })
})
