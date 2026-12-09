import type { Server } from "node:http"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createClient, forgetRegisteredDraftModels, registerDraftModels, type AnyDatabase } from "../src/index.js"
import { jwtSecret, restUrl, startRestProxy, token } from "./support/drafts-stack.js"

/**
 * An editor's insert and update on a drafts model keyed on two fields, against a real PostgREST
 * and Postgres. This is the proof that PostgREST resolves `{model_table, record_key}` to the jsonb
 * overload of the publishing functions rather than the text one.
 *
 * Needs the stack of `draft-update.integration.test.ts` (`SUPATYPE_DRAFTS_REST_URL` and
 * `SUPATYPE_DRAFTS_JWT_SECRET`) built from a schema holding `memberships`: a model with
 * `versions: { drafts: true }` keyed on `org` (text) and `seat` (integer), with a text column
 * `role`, whose create and update the `editor` role may do. Set `SUPATYPE_DRAFTS_COMPOSITE=1` to say
 * it does. Skips otherwise, and so has not run in any environment without that stack.
 */
const hasStack = restUrl !== undefined && jwtSecret !== undefined && process.env["SUPATYPE_DRAFTS_COMPOSITE"] === "1"
const EDITOR = "11111111-1111-1111-1111-111111111111"

describe.skipIf(!hasStack)("an API editor's writes on a drafts model with a composite key", () => {
  let proxy: Server
  let base = ""

  beforeAll(async () => {
    const started = await startRestProxy()
    proxy = started.server
    base = started.base
    registerDraftModels({ version: 1, tables: { memberships: { primaryKeys: ["org", "seat"] } } })
  })

  afterAll(async () => {
    forgetRegisteredDraftModels()
    await new Promise<void>((resolve) => proxy.close(() => resolve()))
  })

  const editor = () =>
    createClient<AnyDatabase>({
      url: base,
      anonKey: token({ role: "anon" }),
      headers: { Authorization: `Bearer ${token({ sub: EDITOR, role: "authenticated", app_metadata: { role: "editor" } })}` },
    })

  it("creates a record and reads it back by its whole key", async () => {
    const org = `acme-${Date.now()}`
    const { data, error } = await editor().from("memberships").insert({ org, seat: 3, role: "member" }).select("org,seat,role")
    expect(error).toBeNull()
    expect(data).toEqual([{ org, seat: 3, role: "member" }])
  })

  it("saves a draft of the record an update matches, by its whole key", async () => {
    const org = `beta-${Date.now()}`
    await editor().from("memberships").insert({ org, seat: 1, role: "member" })
    const { data, error } = await editor().from("memberships").update({ role: "admin" }).eq("org", org).eq("seat", 1).select("org,seat,role")
    expect(error).toBeNull()
    expect(data).toEqual([{ org, seat: 1, role: "admin" }])
  })

  it("names a record by record_key through the publishing functions", async () => {
    const org = `gamma-${Date.now()}`
    await editor().from("memberships").insert({ org, seat: 2, role: "member" })
    const published = await editor().rpc("publish", { model_table: "memberships", record_key: { org, seat: 2 } }, { schema: "supatype" })
    expect(published.error).toBeNull()
  })
})
