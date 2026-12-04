// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { ModelMcpDocs } from "../src/views/ModelMcpDocs.js"
import { testClient, testModel } from "./support.js"

/**
 * A model's app MCP tab: the tools an agent is given, built from the model entry the server serves
 * (`GET /admin/v1/config/mcp`), with each schema and which operations are switched off.
 */

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })

const FIELDS = [
  { name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null },
  { name: "status", type: "text", readable: true, writable: true, required: true, enum: ["open", "done"], description: "open, done or archived" },
]

const TASK = { model: "Task", table: "task", tool_prefix: "task", key: ["id"], description: "A to-do item", operations: ["read", "create", "delete"], fields: FIELDS, versions: false }

function config(over: Record<string, unknown> = {}): unknown {
  return { enabled: true, consent_url: null, models: [TASK], disabled_operations: {}, ...over }
}

let root: Root | null = null
let container: HTMLElement

async function render(answer: unknown, tableName = "task"): Promise<void> {
  vi.stubGlobal("fetch", async () => Response.json(answer))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () =>
    root!.render(
      <AdminClientContext.Provider value={CLIENT}>
        <ModelMcpDocs model={testModel({ name: "task", label: "Task", tableName })} />
      </AdminClientContext.Provider>,
    ),
  )
  for (let i = 0; i < 5; i++) await act(async () => {})
}

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true })

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = null
  container.remove()
  vi.unstubAllGlobals()
})

const text = (): string => container.textContent ?? ""

describe("the model's app MCP tab", () => {
  it("lists a tool for each declared operation, and none for one the schema leaves out", async () => {
    await render(config())
    for (const name of ["task_list", "task_get", "task_create", "task_delete"]) expect(text()).toContain(name)
    expect(text()).not.toContain("task_update")
    expect(text()).not.toContain("task_publish")
    expect(text()).not.toContain("whoami")
  })

  it("shows a tool's description and hints", async () => {
    await render(config())
    expect(text()).toContain("List Task records you can see, filtered, ordered and paged (limit 1 to 100). A to-do item")
    expect(text()).toContain("readOnlyHint")
    expect(text()).toContain("destructiveHint")
    expect(text()).not.toContain("openWorldHint")
  })

  it("shows the field description and the enum in the input schema", async () => {
    await render(config())
    expect(text()).toContain("open, done or archived")
    expect(text()).toContain("string: open, done")
  })

  it("shows the list tool's cursor, its output fields and the output cap", async () => {
    await render(config())
    expect(text()).toContain("cursor")
    expect(text()).toContain("nextCursor")
    expect(text()).toContain("records[].status")
    expect(text()).toContain("capped at 131072 bytes")
  })

  it("asks for the delete confirmation unless the schema turns it off", async () => {
    await render(config())
    expect(text()).toContain("confirm")
    await act(async () => root!.unmount())
    root = null
    container.remove()
    await render(config({ models: [{ ...TASK, confirm_delete: false }] }))
    expect(text()).not.toContain("confirm")
  })

  it("marks an operation switched off at runtime and only that one", async () => {
    await render(config({ disabled_operations: { Task: ["delete"] } }))
    const cards = [...container.querySelectorAll('[data-ui="card"]')]
    const of = (name: string) => cards.find((c) => c.textContent?.includes(name))?.textContent ?? ""
    expect(of("task_delete")).toContain("Switched off")
    expect(of("task_create")).not.toContain("Switched off")
  })

  it("marks every tool when the whole app is switched off", async () => {
    await render(config({ disabled_operations: { "*": "all" } }))
    expect((text().match(/Switched off/g) ?? []).length).toBe(4)
  })

  it("says single-record tools cannot be used when the model has no key, and lists them as the server does", async () => {
    const { key: _key, ...keyless } = TASK
    await render(config({ models: [{ ...keyless, operations: ["read", "update", "delete"] }] }))
    expect(text()).toContain("has no key")
    expect(text()).toContain("cannot be addressed")
    for (const name of ["task_list", "task_get", "task_update", "task_delete"]) expect(text()).toContain(name)
  })

  it("does not say it for a model with a key", async () => {
    await render(config())
    expect(text()).not.toContain("has no key")
  })

  it("says so when the model has no mcp block", async () => {
    await render(config(), "other")
    expect(text()).toContain("has no mcp block")
  })

  it("shows the bulk tool for a model with an upsert key, with its records limit, and not without one", async () => {
    await render(config({ models: [{ ...TASK, operations: ["read", "create", "update"], upsert_key: "id" }] }))
    expect(text()).toContain("task_bulk")
    expect(text()).toContain("records[]")
    expect(text()).toContain("idempotentHint")
    await act(async () => root!.unmount())
    root = null
    container.remove()
    await render(config({ models: [{ ...TASK, operations: ["read", "create", "update"] }] }))
    expect(text()).not.toContain("task_bulk")
  })

  it("switches the bulk tool off with the create operation, and with update", async () => {
    await render(config({ models: [{ ...TASK, operations: ["read", "create", "update"], upsert_key: "id" }], disabled_operations: { Task: ["create"] } }))
    const card = [...container.querySelectorAll('[data-ui="card"]')].find((c) => c.textContent?.includes("task_bulk"))
    expect(card?.textContent).toContain("Switched off")
  })

  it("switches the bulk tool off when update alone is off, and leaves create on", async () => {
    await render(config({ models: [{ ...TASK, operations: ["read", "create", "update"], upsert_key: "id" }], disabled_operations: { Task: ["update"] } }))
    const card = (name: string) => [...container.querySelectorAll('[data-ui="card"]')].find((c) => c.textContent?.includes(name))
    expect(card("task_bulk")?.textContent).toContain("Switched off")
    expect(card("task_create")?.textContent).not.toContain("Switched off")
  })
})

describe("the children of a model", () => {
  const STEP_FIELDS = [
    { name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null },
    { name: "task_id", type: "uuid", readable: true, writable: true, required: true, enum: null, description: null },
    { name: "title", type: "text", readable: true, writable: true, required: true, enum: null, description: null },
  ]
  const STEP = { model: "Step", table: "step", tool_prefix: "step", key: ["id"], description: "One step", operations: ["read", "create", "update", "delete"], fields: STEP_FIELDS, versions: false }
  const PARENT = {
    ...TASK,
    operations: ["read", "create", "update"],
    children: [{ field: "steps", table: "step", schema: "public", foreign_key: ["task_id"], references: ["id"], ops: ["create", "update", "delete"], max: 12 }],
  }
  const rowOf = (): string => [...container.querySelectorAll("tr")].find((r) => r.textContent?.includes("steps"))?.textContent ?? ""

  it("lists each relation with its child model, ops and most records", async () => {
    await render(config({ models: [PARENT, STEP] }))
    expect(text()).toContain("Children")
    const row = rowOf()
    expect(row).toContain("Step")
    for (const op of ["create", "update", "delete"]) expect(row).toContain(op)
    expect(row).toContain("12")
  })

  it("says the link to the parent is filled in, and that deletes ask first when the child confirms them", async () => {
    await render(config({ models: [PARENT, STEP] }))
    expect(text()).toContain("The link to the parent (task_id) is filled in for you")
    expect(text()).toContain("asks first")
  })

  it("does not say deletes ask first when the child does not confirm them", async () => {
    await render(config({ models: [PARENT, { ...STEP, confirm_delete: false }] }))
    expect(text()).not.toContain("asks first")
  })

  it("gives the create and update tools their children arguments", async () => {
    await render(config({ models: [PARENT, STEP] }))
    expect(text()).toContain("steps.create[].title")
  })

  it("shows nothing for a model with no children, or whose child is not exposed", async () => {
    await render(config())
    expect(text()).not.toContain("Children")
    await act(async () => root!.unmount())
    root = null
    container.remove()
    await render(config({ models: [PARENT] }))
    expect(text()).not.toContain("Children")
  })
})
