// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRecordPersist } from "../src/hooks/useRecordPersist.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { applyStudioKeeps, studioKeptColumns } from "../src/lib/field-access-layout.js"
import { normalizeAdminConfig } from "../src/lib/normalize-admin-config.js"
import type { ModelConfig } from "../src/config.js"
import { testClient, testField, testModel } from "./support.js"

/**
 * The engine names the columns the Studio guard keeps (owner fields, a database-filled key,
 * created_at, stamped timestamps) as `studioKeeps`. A caller acting in Studio mode sees them read
 * only and never sends them, on create or update.
 */

const MODEL = testModel({
  fields: [testField({ name: "title" }), testField({ name: "owner_id" }), testField({ name: "created_at" })],
  studioKeeps: ["owner_id", "created_at"],
})

describe("reading studioKeeps from the admin config", () => {
  const model = (extra: Record<string, unknown>) =>
    normalizeAdminConfig({ models: [{ name: "post", tableName: "post", fields: [], ...extra }] }).models[0]

  it("carries the list", () => {
    expect(model({ studioKeeps: ["owner_id", "created_at"] })?.studioKeeps).toEqual(["owner_id", "created_at"])
  })

  it("is absent when the engine sends none, or something else", () => {
    expect(model({})).not.toHaveProperty("studioKeeps")
    expect(model({ studioKeeps: "owner_id" })).not.toHaveProperty("studioKeeps")
  })
})

describe("which columns Studio keeps", () => {
  it("are the named ones in studio mode", () => {
    expect(studioKeptColumns(MODEL, "studio")).toEqual(["owner_id", "created_at"])
  })

  it("are none in any other mode", () => {
    for (const mode of ["self", "elevated", "anon"] as const) expect(studioKeptColumns(MODEL, mode)).toEqual([])
  })

  it("are none when the model names none", () => {
    expect(studioKeptColumns(testModel(), "studio")).toEqual([])
  })
})

describe("the form's fields", () => {
  it("render the kept ones read only, and leave the rest alone", () => {
    const fields = applyStudioKeeps(MODEL.fields, ["owner_id", "created_at"])
    expect(fields.map((f) => [f.name, f.readOnly === true])).toEqual([
      ["title", false],
      ["owner_id", true],
      ["created_at", true],
    ])
  })

  it("come back untouched when nothing is kept", () => {
    expect(applyStudioKeeps(MODEL.fields, [])).toBe(MODEL.fields)
  })
})

interface Sent { method: string; body: unknown }
let sent: Sent[]
let container: HTMLDivElement
let root: Root
let persist: () => Promise<string | null>

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  sent = []
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    sent.push({ method: init?.method ?? "GET", body })
    return Response.json([{ id: "r1" }], { status: 200 })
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

function Probe(props: { model: ModelConfig; recordId: string | undefined; values: Record<string, unknown>; locked: readonly string[] }): null {
  const report = { setError: () => {}, setFieldErrors: () => {}, setDetails: () => {} }
  persist = useRecordPersist(props.model, props.recordId, props.values, report, props.locked, null).persist
  return null
}

async function save(recordId: string | undefined, values: Record<string, unknown>, locked: readonly string[]): Promise<void> {
  await act(async () =>
    root.render(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <Probe model={MODEL} recordId={recordId} values={values} locked={locked} />
      </AdminClientContext.Provider>,
    ),
  )
  await act(async () => { await persist() })
}

describe("saving with kept columns locked", () => {
  const values = { title: "T", owner_id: "someone", created_at: "2026-01-01" }
  const kept = studioKeptColumns(MODEL, "studio")

  it("leaves them out of a create", async () => {
    await save(undefined, values, kept)
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({ title: "T" })
  })

  it("leaves them out of an update", async () => {
    await save("r1", values, kept)
    expect(sent.find((s) => s.method === "PATCH")?.body).toEqual({ title: "T" })
  })
})
