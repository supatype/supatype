import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, isVersionConflict, type AnyDatabase } from "../src/index.js"
import { fetchCall, header, jsonResponse, mockFetch, type FetchMock } from "./support/fetch-mock.js"

// A plain insert or update of a versioned model says how to bump, what changed and which version it
// read through `.version(...)`, which sets the three Supatype-* headers PostgREST hands the database.

const BASE = "http://localhost:18473"

function serve(fetch: FetchMock): FetchMock {
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })
const ok = () => mockFetch(() => Promise.resolve(new Response(null, { status: 204 })))

afterEach(() => vi.unstubAllGlobals())

describe("version()", () => {
  it("sets the three headers on an update", async () => {
    const fetch = serve(ok())
    await client()
      .from("interface")
      .update({ name: "x" })
      .eq("id", "1")
      .version({ bump: "major", summary: "Breaking rename", expected: "1.2.3" })
    const { init } = fetchCall(fetch)
    expect(header(init, "Supatype-Version-Bump")).toBe("major")
    expect(header(init, "Supatype-Change-Summary")).toBe("Breaking rename")
    expect(header(init, "Supatype-Expected-Version")).toBe("1.2.3")
  })

  it("works on an insert and sends an integer version as text", async () => {
    const fetch = serve(ok())
    await client().from("interface").insert({ name: "x" }).version({ expected: 7 })
    const { init } = fetchCall(fetch)
    expect(header(init, "Supatype-Expected-Version")).toBe("7")
    expect(header(init, "Supatype-Version-Bump")).toBeNull()
    expect(header(init, "Supatype-Change-Summary")).toBeNull()
  })

  it("sends no version header without the call", async () => {
    const fetch = serve(ok())
    await client().from("interface").update({ name: "x" }).eq("id", "1")
    expect(header(fetchCall(fetch).init, "Supatype-Expected-Version")).toBeNull()
  })

  it("refuses a summary a header cannot carry, sending nothing", async () => {
    const fetch = serve(ok())
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1").version({ summary: "Added ✓" })
    expect(error?.message).toMatch(/summary/i)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("refuses a summary with a line break", async () => {
    const fetch = serve(ok())
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1").version({ summary: "a\nb" })
    expect(error).not.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("version_conflict from REST", () => {
  const detail = JSON.stringify({ code: "version_conflict", table: "interface", key: "1", expected: "1.0.1", current: "1.0.2" })

  it("is a VersionConflictError read from the PostgREST error's details", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ code: "PT409", message: "version_conflict", details: detail, hint: "Read the record again." }, 409))))
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1").version({ expected: "1.0.1" })
    expect(isVersionConflict(error)).toBe(true)
    if (isVersionConflict(error)) {
      expect(error.expected).toBe("1.0.1")
      expect(error.current).toBe("1.0.2")
      expect(error.status).toBe(409)
      expect(error.hint).toBe("Read the record again.")
    }
  })

  it("is one when the PostgREST pin answers the SQLSTATE as 400 and the code is in the details", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ code: "PT409", message: "version_conflict", details: detail }, 400))))
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1")
    expect(isVersionConflict(error)).toBe(true)
  })

  it("is one when a gateway answers the nested route's body for a REST write", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ code: "version_conflict", message: "m", expected_version: "1", current_version: "2" }, 409))))
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1")
    expect(isVersionConflict(error)).toBe(true)
  })

  it("leaves an unrelated 409 as an ordinary error", async () => {
    serve(mockFetch(() => Promise.resolve(jsonResponse({ code: "23505", message: "duplicate key" }, 409))))
    const { error } = await client().from("interface").insert({ name: "x" })
    expect(isVersionConflict(error)).toBe(false)
    expect(error?.code).toBe("23505")
  })
})
