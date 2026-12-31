// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRecordPersist } from "../src/hooks/useRecordPersist.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { useOnContentChanged } from "../src/lib/content-changes.js"
import type { ModelConfig } from "../src/config.js"
import { testClient, testField, testModel } from "./support.js"

/**
 * An edit sends the fields the person changed, and nothing when none changed. A create is not an
 * edit and still sends the whole form.
 */

const FIELDS = [
  testField({ name: "id", widget: "uuid", readOnly: true }),
  testField({ name: "title" }),
  testField({ name: "blurb" }),
  testField({ name: "meta", widget: "json" }),
]
const LOADED = { id: "r1", title: "Hello", blurb: null, meta: { a: [1, 2] } }

interface Sent { method: string; url: string; body: unknown }
let sent: Sent[]
let container: HTMLDivElement
let root: Root
let persist: () => Promise<string | null>

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    sent.push({ method: init?.method ?? "GET", url: String(input), body })
    return Response.json({ id: "r1" }, { status: 200 })
  })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function Probe(props: { model: ModelConfig; recordId: string | undefined; values: Record<string, unknown>; baseline: Record<string, unknown> | null; locked?: readonly string[] }): null {
  const report = { setError: () => {}, setFieldErrors: () => {}, setDetails: () => {} }
  persist = useRecordPersist(props.model, props.recordId, props.values, report, props.locked ?? [], props.baseline).persist
  return null
}

async function save(model: ModelConfig, recordId: string | undefined, values: Record<string, unknown>, baseline: Record<string, unknown> | null, locked: readonly string[] = []): Promise<string | null> {
  await act(async () =>
    root.render(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <Probe model={model} recordId={recordId} values={values} baseline={baseline} locked={locked} />
      </AdminClientContext.Provider>,
    ),
  )
  let id: string | null = null
  await act(async () => { id = await persist() })
  return id
}

const PLAIN = testModel({ name: "post", tableName: "post", fields: FIELDS })
const DRAFTS = testModel({ name: "post", tableName: "post", fields: FIELDS, versions: { drafts: true, keep: 20, versionsTable: "post_versions", localizedColumns: [] } })
const writes = (): Sent[] => sent.filter((s) => s.method !== "GET")

describe("saying that content was saved", () => {
  function Listener({ hear }: { hear: () => void }): null { useOnContentChanged(hear); return null }

  it.each([
    ["an edit", PLAIN, "r1"], ["an edit of a model with drafts", DRAFTS, "r1"],
    ["a new record", PLAIN, undefined], ["a new record of a model with drafts", DRAFTS, undefined],
  ])("%s says so once", async (_what, model, recordId) => {
    const hear = vi.fn()
    const beside = document.createElement("div")
    const listening = createRoot(beside)
    act(() => listening.render(<Listener hear={hear} />))
    await save(model, recordId, { ...LOADED, title: "Hello again" }, recordId === undefined ? null : LOADED)
    expect(hear).toHaveBeenCalledTimes(1)
    act(() => listening.unmount())
  })
})

describe("saving an edit", () => {
  it("sends only the changed field", async () => {
    await save(PLAIN, "r1", { ...LOADED, title: "Hello again" }, LOADED)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]?.method).toBe("PATCH")
    expect(writes()[0]?.body).toEqual({ title: "Hello again" })
  })

  it("sends nothing and still succeeds when nothing changed", async () => {
    const id = await save(PLAIN, "r1", { ...LOADED }, LOADED)
    expect(id).toBe("r1")
    expect(sent).toHaveLength(0)
  })

  it("treats deep-equal JSON as unchanged", async () => {
    await save(PLAIN, "r1", { ...LOADED, meta: { a: [1, 2] }, title: "T" }, LOADED)
    expect(writes()[0]?.body).toEqual({ title: "T" })
  })

  it("reads a blank text and a null as the same value", async () => {
    const id = await save(PLAIN, "r1", { ...LOADED, blurb: "" }, LOADED)
    expect(id).toBe("r1")
    expect(sent).toHaveLength(0)
  })

  it("sends the whole form when nothing was loaded to compare with", async () => {
    await save(PLAIN, "r1", { ...LOADED }, null)
    expect(writes()[0]?.body).toEqual({ title: "Hello", blurb: null, meta: { a: [1, 2] } })
  })

  it("sends only the change to a draft too, since create_draft merges it onto the newest version", async () => {
    await save(DRAFTS, "r1", { ...LOADED, title: "Draft" }, LOADED)
    expect(writes()).toHaveLength(1)
    expect(writes()[0]?.url).toContain("create_draft")
    expect(writes()[0]?.body).toEqual({ model_table: "post", record_id: "r1", data: { title: "Draft" } })
  })
})

describe("a column this caller may not send", () => {
  it("stays out of the body even when the form and the baseline disagree on it", async () => {
    await save(PLAIN, "r1", { ...LOADED, title: "Changed", blurb: "form differs" }, LOADED, ["blurb"])
    expect(writes()).toHaveLength(1)
    expect(writes()[0]?.body).toEqual({ title: "Changed" })
  })
})

describe("creating a record", () => {
  it("sends every field", async () => {
    await save(PLAIN, undefined, { title: "New", blurb: null }, null)
    expect(writes()[0]?.method).toBe("POST")
    expect(writes()[0]?.body).toEqual({ title: "New", blurb: null })
  })
})
