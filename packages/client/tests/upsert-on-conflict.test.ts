import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, type AnyDatabase } from "../src/index.js"
import { runMutation } from "../src/bindings.js"
import { fetchCall, header, jsonResponse, mockFetch, type FetchMock } from "./support/fetch-mock.js"

// A composite unique key used to need a raw REST call: PostgREST resolves a conflict on the primary
// key unless `on_conflict` names the columns of another unique constraint.

const BASE = "http://localhost:18473"

type Membership = { id: string; org_id: string; user_id: string; role: string }
type MembershipDB = {
  public: { Tables: { memberships: { Row: Membership; Insert: Omit<Membership, "id">; Update: Partial<Membership> } } }
}

const typed = () => createClient<MembershipDB>({ url: BASE, anonKey: "anon-key", auth: { persistSession: false } })
const untyped = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key", auth: { persistSession: false } })

function serve(): FetchMock {
  const fetch = mockFetch(() => Promise.resolve(jsonResponse([], 201)))
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const row = { org_id: "o", user_id: "u", role: "admin" }

function sent(fetch: FetchMock): { url: URL; prefer: string | null } {
  const call = fetchCall(fetch)
  return { url: new URL(call.url), prefer: header(call.init, "Prefer") }
}

describe("upsert onConflict", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("sends the columns as on_conflict and merges", async () => {
    const fetch = serve()
    await typed().from("memberships").upsert(row, { onConflict: ["org_id", "user_id"] })
    const { url, prefer } = sent(fetch)
    expect(url.searchParams.get("on_conflict")).toBe("org_id,user_id")
    expect(prefer).toBe("resolution=merge-duplicates")
  })

  it("takes one column as a plain name", async () => {
    const fetch = serve()
    await typed().from("memberships").upsert(row, { onConflict: "user_id" })
    expect(sent(fetch).url.searchParams.get("on_conflict")).toBe("user_id")
  })

  it("keeps return=representation beside the merge when select() follows", async () => {
    const fetch = serve()
    await typed().from("memberships").upsert(row, { onConflict: ["org_id", "user_id"] }).select()
    const { url, prefer } = sent(fetch)
    expect(url.searchParams.get("on_conflict")).toBe("org_id,user_id")
    expect(prefer).toBe("resolution=merge-duplicates,return=representation")
  })

  it("sends no on_conflict without the option, as before", async () => {
    const fetch = serve()
    await typed().from("memberships").upsert(row)
    const { url, prefer } = sent(fetch)
    expect(url.searchParams.has("on_conflict")).toBe(false)
    expect(prefer).toBe("resolution=merge-duplicates")
  })

  it("sends none for an empty list", async () => {
    const fetch = serve()
    await typed().from("memberships").upsert(row, { onConflict: [] })
    expect(sent(fetch).url.searchParams.has("on_conflict")).toBe(false)
  })

  it("reaches the framework bindings through runMutation", async () => {
    const fetch = serve()
    await runMutation(untyped(), "memberships", "upsert", row, { onConflict: ["org_id", "user_id"] })
    expect(sent(fetch).url.searchParams.get("on_conflict")).toBe("org_id,user_id")
  })

  it("refuses a column the model does not have at compile time", () => {
    const table = typed().from("memberships")
    // @ts-expect-error "usr_id" is not a field of memberships
    void table.upsert(row, { onConflict: ["org_id", "usr_id"] })
    // @ts-expect-error a single misspelt name is refused too
    void table.upsert(row, { onConflict: "usr_id" })
  })
})
