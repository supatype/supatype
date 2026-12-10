// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRecordPersist } from "../src/hooks/useRecordPersist.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import type { ModelConfig } from "../src/config.js"
import { recordIdOf } from "../src/lib/record-key.js"
import { testClient, testField, testModel } from "./support.js"

/** Saving a record of a model keyed on two fields changes that record, never its neighbours. */

const MODEL = testModel({
  name: "Membership",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  primaryKeyTyped: true,
  fields: [testField({ name: "org" }), testField({ name: "seat" }), testField({ name: "role" })],
})
const LOADED = { org: "acme", seat: "3", role: "admin" }

interface Sent { method: string; url: URL; body: unknown }
let sent: Sent[]
let container: HTMLDivElement
let root: Root
let persist: () => Promise<string | null>

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    sent.push({ method: init?.method ?? "GET", url: new URL(input), body })
    return Response.json(LOADED, { status: 200 })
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

function Probe(props: { model: ModelConfig; recordId: string | undefined; values: Record<string, unknown>; baseline: Record<string, unknown> | null }): null {
  const report = { setError: () => {}, setFieldErrors: () => {}, setDetails: () => {} }
  persist = useRecordPersist(props.model, props.recordId, props.values, report, [], props.baseline).persist
  return null
}

async function save(recordId: string | undefined, values: Record<string, unknown>, baseline: Record<string, unknown> | null): Promise<string | null> {
  await act(async () =>
    root.render(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <Probe model={MODEL} recordId={recordId} values={values} baseline={baseline} />
      </AdminClientContext.Provider>,
    ),
  )
  let id: string | null = null
  await act(async () => { id = await persist() })
  return id
}

describe("saving a record of a model keyed on two fields", () => {
  it("filters on every key field", async () => {
    await save(recordIdOf(MODEL, LOADED), { ...LOADED, role: "owner" }, LOADED)
    const write = sent.find((s) => s.method === "PATCH")
    expect(write?.url.searchParams.get("org")).toBe("eq.acme")
    expect(write?.url.searchParams.get("seat")).toBe("eq.3")
    expect(write?.body).toEqual({ role: "owner" })
  })

  it("creates with both key fields and answers with the id of the new record", async () => {
    const id = await save(undefined, { org: "acme", seat: "3", role: "admin" }, null)
    const write = sent.find((s) => s.method === "POST")
    expect(write?.body).toEqual({ org: "acme", seat: "3", role: "admin" })
    expect(id).toBe(recordIdOf(MODEL, LOADED))
  })

  it("does not send the key fields when editing", async () => {
    await save(recordIdOf(MODEL, LOADED), { org: "other", seat: "9", role: "owner" }, LOADED)
    const write = sent.find((s) => s.method === "PATCH")
    expect(write?.body).toEqual({ role: "owner" })
  })
})
