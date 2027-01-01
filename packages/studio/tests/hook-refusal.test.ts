// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SupatypeClient } from "@supatype/client"
import { explainRefusal } from "../src/lib/database-refusal.js"
import { insertRow } from "../src/lib/data-browser-insert.js"
import { duplicateRecord } from "../src/lib/duplicate-record.js"
import { publishWaitingChange } from "../src/lib/publish-waiting.js"
import { createDraft, createRecord, publish, type RecordError } from "../src/lib/publishing.js"
import { testClient, testField, testModel } from "./support.js"

/**
 * A before hook refuses a write with words for the person saving. Studio said "The database refused
 * this change." and hid them. The answers below go through the real client, so what reaches
 * `explainRefusal` is what reaches it in Studio.
 */

const HOOK = "Stripe said: Invalid non-negative integer"
const FALLBACK = "The database refused this change."
const MODEL = testModel({ fields: [testField({ name: "title", label: "Title" })] })
const DRAFTS = testModel({
  fields: MODEL.fields,
  versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: [] },
})

afterEach(() => { vi.unstubAllGlobals() })

function answer(status: number, body: unknown): SupatypeClient {
  vi.stubGlobal("fetch", async () => Response.json(body, { status }))
  return testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
}

async function insertError(status: number, body: unknown): Promise<RecordError> {
  const { error } = await answer(status, body).from("posts").insert({ title: "A" })
  if (error === null) throw new Error("expected a refusal")
  return error
}

const explain = (error: RecordError) => explainRefusal(error, MODEL.fields, {})

describe("a hook's refusal", () => {
  it.each([
    ["the default status", 422, { message: HOOK }],
    ["its own status", 409, { message: HOOK }],
    ["its own code", 409, { message: HOOK, code: "card_declined" }],
  ])("is the banner on a table write with %s", async (_name, status, body) => {
    expect(explain(await insertError(status, body))).toEqual({ field: null, message: null, banner: HOOK, details: null })
  })

  it.each(["you are not permitted to sell below cost", "invalid input value for price"])(
    "is not reworded when it reads like a database message: %s",
    async (message) => {
      expect(explain(await insertError(422, { message })).banner).toBe(message)
    },
  )

  it("is the banner on a create through an RPC, which gets a made-up code from the client", async () => {
    const { error } = await createRecord(answer(422, { message: HOOK }), DRAFTS, { title: "A" })
    expect(error?.code).toBe("PGRST422")
    if (error === null) throw new Error("expected a refusal")
    expect(explain(error).banner).toBe(HOOK)
  })

  it.each([
    ["saving a draft", (client: SupatypeClient) => createDraft(client, DRAFTS, "r1", { title: "A" })],
    ["publishing", (client: SupatypeClient) => publish(client, DRAFTS, "r1")],
  ])("is the banner when %s", async (_name, act) => {
    const { error } = await act(answer(422, { message: HOOK }))
    if (error === null) throw new Error("expected a refusal")
    expect(explain(error).banner).toBe(HOOK)
  })

  it("is what a waiting change says it was refused for", async () => {
    vi.stubGlobal("fetch", async (input: string) => (
      input.includes("/rpc/") ? Response.json({ message: HOOK }, { status: 422 }) : Response.json([])
    ))
    const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
    const versions = { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: [] }
    const entry = { model: { ...DRAFTS, versions }, recordId: "r1", version: 1, title: "A", savedAt: "2026-12-01T00:00:00Z", kind: "new" as const }
    expect(await publishWaitingChange(client, entry)).toBe(HOOK)
  })

  it("is kept after a data browser insert whose publish was refused", async () => {
    vi.stubGlobal("fetch", async (input: string) => (
      input.includes("/rpc/publish") ? Response.json({ message: HOOK }, { status: 422 }) : Response.json({ record_id: "r1" })
    ))
    const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
    const outcome = await insertRow(client, { table: "posts", model: DRAFTS }, { title: "A" }, "publish")
    expect(outcome.lead).toBe("The record was created as a draft, but publishing it was refused:")
    if (outcome.error === null) throw new Error("expected a refusal")
    expect(explain(outcome.error).banner).toBe(HOOK)
  })

  it("is the message a refused duplicate gives", async () => {
    const outcome = await duplicateRecord(answer(422, { message: HOOK }), MODEL, { id: "r1", title: "A" })
    expect(outcome).toEqual({ kind: "failed", message: HOOK, details: null })
  })
})

describe("any other refusal it has no words for", () => {
  it.each([
    ["a SQLSTATE", 400, { code: "40001", message: "could not serialize access", details: null, hint: null }],
    ["a PostgREST code", 400, { code: "PGRST204", message: "Could not find the 'x' column of 'posts'" }],
    ["a raised exception's status", 409, { code: "PT409", message: "raw text" }],
    ["a detail line", 400, { message: "raw text", details: "Key (id)=(1)" }],
    ["a server fault", 500, { message: "raw text" }],
    ["a body that is not JSON", 413, "<html></html>"],
  ])("with %s stays behind Details", async (_name, status, body) => {
    const out = explain(await insertError(status, body))
    expect(out.banner).toBe(FALLBACK)
    expect(out.details).not.toBeNull()
  })

  it("keeps the fallback through an RPC", async () => {
    const { error } = await publish(answer(400, { code: "40001", message: "could not serialize access" }), DRAFTS, "r1")
    if (error === null) throw new Error("expected a refusal")
    expect(explain(error).banner).toBe(FALLBACK)
  })

  it("still words the gateway's own refusals, which carry no code", async () => {
    const error = await insertError(403, { error: "forbidden", message: 'Studio role "viewer" cannot perform this request' })
    expect(explain(error).banner).toBe("This change isn't allowed by your Studio role.")
  })
})
