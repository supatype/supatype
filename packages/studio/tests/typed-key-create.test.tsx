// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditFormFieldList } from "../src/components/EditFormFieldList.js"
import { useRecordPersist } from "../src/hooks/useRecordPersist.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { keyIsEntered, splitEditFields } from "../src/lib/edit-field-layout.js"
import type { ModelConfig } from "../src/config.js"
import { testClient, testField, testModel } from "./support.js"

/**
 * A model keyed on a column the database does not fill (an ISO code, say) must be creatable from
 * Studio: the key is typed on create and sent. Once the record exists the key is fixed: shown read
 * only and never sent. A key the database fills is read only in the admin config, so it stays out
 * of a create form and out of the body.
 */

const TYPED = testModel({
  name: "country",
  tableName: "country",
  primaryKey: "code",
  primaryKeyTyped: true,
  fields: [testField({ name: "code", required: true }), testField({ name: "title" })],
})
// An engine from before primaryKeyTyped sends none: the key is not entered, whatever its readOnly.
const UNFLAGGED = testModel({
  name: "legacy",
  tableName: "legacy",
  primaryKey: "code",
  fields: [testField({ name: "code" }), testField({ name: "title" })],
})
const FILLED = testModel({
  name: "post",
  tableName: "post",
  primaryKey: "id",
  fields: [testField({ name: "id", widget: "uuid", readOnly: true }), testField({ name: "title" })],
})

describe("the key field in the layout", () => {
  const ctx = (m: ModelConfig, isCreate: boolean) => ({ keyColumns: [m.primaryKey], isCreate, keyEntered: keyIsEntered(m) })

  it("is a main field on create when the caller types it", () => {
    const { mainFields } = splitEditFields(TYPED.fields, ctx(TYPED, true))
    expect(mainFields.map((f) => f.name)).toEqual(["code", "title"])
  })

  it("is left off a create form when the database fills it", () => {
    const { mainFields, metaFields } = splitEditFields(FILLED.fields, ctx(FILLED, true))
    expect([...mainFields, ...metaFields].map((f) => f.name)).toEqual(["title"])
  })

  it("is left off a create form when the config does not say the caller types it", () => {
    const { mainFields, metaFields } = splitEditFields(UNFLAGGED.fields, ctx(UNFLAGGED, true))
    expect([...mainFields, ...metaFields].map((f) => f.name)).toEqual(["title"])
  })

  it("is record info on an existing record", () => {
    const { mainFields, metaFields } = splitEditFields(TYPED.fields, ctx(TYPED, false))
    expect(mainFields.map((f) => f.name)).toEqual(["title"])
    expect(metaFields.map((f) => f.name)).toEqual(["code"])
  })
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function renderList(keyEditable: boolean): HTMLInputElement {
  act(() =>
    root.render(
      <EditFormFieldList
        fields={[TYPED.fields[0]!]}
        values={{ code: "GB" }}
        onChange={() => undefined}
        keyColumns={["code"]}
        currentLocale="en"
        defaultLocale="en"
        recordSyncKey="k"
        slugFollowSource={false}
        keyEditable={keyEditable}
      />,
    ),
  )
  const input = container.querySelector("input")
  if (input === null) throw new Error("no input")
  return input
}

describe("the key field's input", () => {
  it("is editable while creating", () => {
    const input = renderList(true)
    expect(input.disabled || input.readOnly).toBe(false)
  })

  it("is read only on an existing record", () => {
    const input = renderList(false)
    expect(input.disabled || input.readOnly).toBe(true)
  })
})

interface Sent { method: string; body: unknown }
let sent: Sent[]
let persist: () => Promise<string | null>

function Probe(props: { model: ModelConfig; recordId: string | undefined; values: Record<string, unknown>; baseline: Record<string, unknown> | null }): null {
  const report = { setError: () => {}, setFieldErrors: () => {}, setDetails: () => {} }
  persist = useRecordPersist(props.model, props.recordId, props.values, report, [], props.baseline).persist
  return null
}

async function save(model: ModelConfig, recordId: string | undefined, values: Record<string, unknown>, baseline: Record<string, unknown> | null): Promise<void> {
  sent = []
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    sent.push({ method: init?.method ?? "GET", body })
    return Response.json([{ [model.primaryKey]: "GB" }], { status: 200 })
  })
  await act(async () =>
    root.render(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <Probe model={model} recordId={recordId} values={values} baseline={baseline} />
      </AdminClientContext.Provider>,
    ),
  )
  await act(async () => { await persist() })
}

const writes = (): Sent[] => sent.filter((s) => s.method !== "GET")

describe("saving the key", () => {
  it("sends an editable key on create", async () => {
    await save(TYPED, undefined, { code: "GB", title: "Britain" }, null)
    expect(writes()[0]?.body).toEqual({ code: "GB", title: "Britain" })
  })

  it("leaves a key out of a create when the config does not say the caller types it", async () => {
    await save(UNFLAGGED, undefined, { code: "GB", title: "Britain" }, null)
    expect(writes()[0]?.body).toEqual({ title: "Britain" })
  })

  it("leaves a database-filled key out of a create", async () => {
    await save(FILLED, undefined, { id: "x", title: "Hello" }, null)
    expect(writes()[0]?.body).toEqual({ title: "Hello" })
  })

  it("never sends the key on an update", async () => {
    await save(TYPED, "GB", { code: "FR", title: "Changed" }, { code: "GB", title: "Britain" })
    expect(writes()[0]?.body).toEqual({ title: "Changed" })
  })
})
