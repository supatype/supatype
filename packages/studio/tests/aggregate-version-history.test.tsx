// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { VersionHistory } from "../src/views/VersionHistory.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { ModelConfig } from "../src/config.js"
import { act, button, isolateEachTest, mount, settle, testClient, testField, testModel } from "./support.js"

isolateEachTest()

// A model that keeps versions without drafts shows its history through the generated version functions:
// each version by label with what changed, a comparison with the current one that names child rows, and a
// restore made against the version the editor saw. A model that keeps drafts reads its snapshot table as before.

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const LOCALE: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => {} }

const AGGREGATE: ModelConfig = testModel({
  name: "Interface",
  label: "Interface",
  tableName: "interface",
  fields: [testField({ name: "name", label: "Name" })],
  versions: { drafts: false, keep: 20, versionsTable: "interface_versions", localizedColumns: [] },
})

const LIST = [
  { version: 3, label: "1.0.2", status: "published", change_summary: "Dropped the total field", created_at: "2026-12-12T10:00:00Z", created_by: "u1" },
  { version: 2, label: "1.0.1", status: "published", change_summary: null, created_at: "2026-12-11T10:00:00Z", created_by: "u2" },
  { version: 1, label: "1.0.0", status: "published", change_summary: "First cut", created_at: "2026-12-10T10:00:00Z", created_by: null },
]

const DIFF = {
  record_id: "i1",
  from: "1.0.0",
  to: "1.0.2",
  fields: [{ field: "name", from: "Order", to: "Orders" }],
  children: {
    fields: {
      added: [{ id: "f9", name: "currency" }],
      removed: [{ id: "f1", name: "total" }],
      changed: [{ key: { id: "f2" }, fields: [{ field: "kind", from: "text", to: "uuid" }] }],
    },
  },
}

interface Call {
  fn: string
  body: Record<string, unknown>
}

/** Answers the version functions and records which were called, with what. */
function serve(answers: Record<string, unknown | Response> = {}): Call[] {
  const calls: Call[] = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const fn = url.pathname.split("/rpc/")[1]
    if (fn === undefined) return Response.json([])
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
    calls.push({ fn, body: typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {} })
    const answer = answers[fn] ?? ({ list_versions: LIST, diff_versions: DIFF, restore_to_version: { record_id: "i1", restored: 1, label: "1.0.0" } } as Record<string, unknown>)[fn]
    return answer instanceof Response ? answer : Response.json(answer)
  })
  return calls
}

async function show(model: ModelConfig, recordId = "i1"): Promise<HTMLElement> {
  const view = await mount(
    <AdminClientContext.Provider value={CLIENT}>
      <LocaleContext.Provider value={LOCALE}>
        <VersionHistory model={model} recordId={recordId} onNavigate={() => {}} />
      </LocaleContext.Provider>
    </AdminClientContext.Provider>,
  )
  await settle()
  return view.container
}

const rowOf = (root: ParentNode, text: string): HTMLElement => {
  const row = Array.from(root.querySelectorAll<HTMLElement>("tbody tr")).find((tr) => tr.textContent?.includes(text))
  if (row === undefined) throw new Error(`no row with ${text}`)
  return row
}

describe("the history of a model that keeps versions without drafts", () => {
  it("lists each version by its label with its summary, and marks the current one", async () => {
    const calls = serve()
    const container = await show(AGGREGATE)
    expect(calls[0]).toEqual({ fn: "list_versions", body: { model_table: "interface", record_id: "i1" } })
    const text = container.textContent ?? ""
    for (const expected of ["1.0.2", "1.0.1", "1.0.0", "Dropped the total field", "First cut"]) expect(text).toContain(expected)
    expect(rowOf(container, "1.0.2").textContent).toContain("Current")
    expect(rowOf(container, "1.0.1").textContent).not.toContain("Current")
  })

  it("names a version of a model with no labels by its number", async () => {
    serve({ list_versions: LIST.map((version) => ({ ...version, label: null })) })
    const container = await show(AGGREGATE)
    expect(rowOf(container, "Dropped the total field").textContent).toContain("v3")
  })

  it("compares the version you pick with the current one, down to the child rows", async () => {
    const calls = serve()
    const container = await show(AGGREGATE)
    await act(() => { rowOf(container, "First cut").click() })
    await settle()
    expect(calls.find((call) => call.fn === "diff_versions")?.body).toEqual({ model_table: "interface", record_id: "i1", from_version: "1.0.0", to_version: "1.0.2" })
    const text = container.textContent ?? ""
    for (const expected of ["Order", "Orders", "currency", "total", "kind", "uuid"]) expect(text).toContain(expected)
    for (const expected of ["Added", "Removed", "Changed"]) expect(text).toContain(expected)
  })

  it("restores a version against the current one, then reads the history again", async () => {
    const calls = serve()
    const container = await show(AGGREGATE)
    await act(() => { button(rowOf(container, "First cut"), "Restore").click() })
    await settle()
    expect(calls.find((call) => call.fn === "restore_to_version")?.body).toEqual({ model_table: "interface", record_id: "i1", version: "1.0.0", expected_version: "1.0.2" })
    expect(calls.filter((call) => call.fn === "list_versions")).toHaveLength(2)
  })

  it("says the record changed when a restore is stale, and does not read again", async () => {
    const detail = JSON.stringify({ code: "version_conflict", table: "interface", key: "i1", expected: "1.0.2", current: "1.0.3" })
    const calls = serve({ restore_to_version: Response.json({ code: "PT409", message: "version_conflict", details: detail }, { status: 409 }) })
    const container = await show(AGGREGATE)
    await act(() => { button(rowOf(container, "First cut"), "Restore").click() })
    await settle()
    expect(container.querySelector("[role=alert]")?.textContent).toContain("changed since")
    expect(calls.filter((call) => call.fn === "list_versions")).toHaveLength(1)
  })

  it("says so for a record with a composite key, which the version functions cannot name", async () => {
    const calls = serve()
    const composite: ModelConfig = { ...AGGREGATE, primaryKeyColumns: ["org", "seat"] }
    const container = await show(composite, JSON.stringify(["acme", 3]))
    expect(calls).toEqual([])
    expect(container.textContent).toContain("composite")
  })
})

describe("the history of a model that keeps drafts", () => {
  it("still reads its snapshot table, and restores as a draft", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      urls.push(String(input instanceof Request ? input.url : input))
      return Response.json([{ id: "s1", version: 1, status: "draft", created_at: "2026-12-10T10:00:00Z", created_by: null, data: { name: "A" }, published_locales: {}, scheduled_locales: {} }])
    })
    const drafts: ModelConfig = { ...AGGREGATE, versions: { drafts: true, keep: 20, versionsTable: "interface_versions", localizedColumns: [] } }
    const container = await show(drafts)
    expect(urls.some((url) => url.includes("/interface_versions"))).toBe(true)
    expect(urls.some((url) => url.includes("/rpc/list_versions"))).toBe(false)
    expect(container.textContent).toContain("Restore as draft")
  })
})
