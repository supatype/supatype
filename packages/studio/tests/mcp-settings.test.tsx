// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { ConnectionCtx } from "../src/hooks/useConnection.js"
import { McpSettings } from "../src/views/McpSettings.js"
import { testClient } from "./support.js"

/**
 * The app MCP's settings page: where it answers, what it exposes with the narrow-only switch, and
 * the agents registered with the project. The server's word is the contract's section 8.5, and the
 * auth server's admin OAuth client API for the last card.
 */

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
const API = "https://api.acme.com"

const ID = { name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null }

const CONFIG = {
  enabled: true,
  consent_url: null,
  models: [
    { model: "Task", table: "task", fields: [ID], versions: false, operations: ["read", "create", "update", "delete"] },
    { model: "Note", table: "note", fields: [ID], versions: false, operations: ["read"] },
  ],
  disabled_operations: {},
}

const CLIENTS = {
  clients: [
    { client_id: "c-1", client_name: "Claude Code", registration_type: "dynamic", redirect_uris: ["http://localhost:33418/callback"] },
  ],
}

interface Call { url: string; method: string; body: unknown }

let root: Root | null = null
let container: HTMLElement
let calls: Call[] = []

interface Answers {
  config?: () => Response
  clients?: () => Response
}

async function render(answers: Answers = {}): Promise<void> {
  calls = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined
    const call = { url, method: init?.method ?? "GET", body }
    calls.push(call)
    if (url.endsWith("/admin/v1/config/mcp")) return call.method === "PATCH" ? Response.json({}) : (answers.config?.() ?? Response.json(CONFIG))
    if (url.includes("/auth/v1/admin/oauth/clients")) return call.method === "DELETE" ? Response.json({}) : (answers.clients?.() ?? Response.json(CLIENTS))
    return Response.json({})
  })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () =>
    root!.render(
      <AdminClientContext.Provider value={CLIENT}>
        <ConnectionCtx.Provider value={{ apiUrl: API }}>
          <McpSettings />
        </ConnectionCtx.Provider>
      </AdminClientContext.Provider>,
    ),
  )
  await settle()
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await act(async () => {})
}

const switchFor = (label: string): HTMLButtonElement | null =>
  container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)

async function click(el: HTMLElement | null): Promise<void> {
  if (el === null) throw new Error("nothing to click")
  await act(async () => { el.click() })
  await settle()
}

const patchBody = (): unknown => calls.find((c) => c.method === "PATCH")?.body

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = null
  container.remove()
  vi.unstubAllGlobals()
})

describe("the app MCP settings page", () => {
  it("shows it on, with the endpoint, the metadata and the default approval page", async () => {
    await render()
    const text = container.textContent ?? ""
    expect(text).toContain("On")
    expect(text).toContain(`${API}/mcp/v1`)
    expect(text).toContain(`${API}/.well-known/oauth-protected-resource/mcp/v1`)
    expect(text).toContain(`${API}/auth/v1/oauth/consent`)
  })

  it("shows the configured approval page when the server reports one", async () => {
    await render({ config: () => Response.json({ ...CONFIG, consent_url: "https://app.acme.com/oauth/consent" }) })
    expect(container.textContent).toContain("https://app.acme.com/oauth/consent")
  })

  it("says it is off, and how to turn it on, when the schema does not enable it", async () => {
    await render({ config: () => Response.json({ ...CONFIG, enabled: false }) })
    expect(container.textContent).toContain("The app MCP is off")
    expect(container.textContent).toContain("mcp.app.enabled")
  })

  it("lists each model with a badge per operation it declares and no more", async () => {
    await render()
    const rows = [...container.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "")
    const task = rows.find((r) => r.startsWith("Task"))
    expect(task).toContain("read")
    expect(task).toContain("delete")
    expect(task).not.toContain("publish")
    expect(switchFor("Note read")).not.toBeNull()
    expect(switchFor("Note delete")).toBeNull()
    expect(switchFor("Task publish")).toBeNull()
  })

  it("reads the config from the admin route", async () => {
    await render()
    expect(calls[0]).toMatchObject({ url: "http://localhost:8000/studio/proxy/admin/v1/config/mcp", method: "GET" })
  })
})

describe("the narrow-only switch", () => {
  it("drops one operation by sending the model's list", async () => {
    await render()
    await click(switchFor("Task delete"))
    expect(patchBody()).toEqual({ disabled_operations: { Task: ["delete"] } })
    expect(switchFor("Task delete")?.getAttribute("aria-checked")).toBe("false")
  })

  it("switches a model off whole", async () => {
    await render()
    await click(switchFor("Task all operations"))
    expect(patchBody()).toEqual({ disabled_operations: { Task: "all" } })
  })

  it("switches everything off with one star entry, and greys the rest out", async () => {
    await render()
    await click(switchFor("Turn everything off"))
    expect(patchBody()).toEqual({ disabled_operations: { "*": "all" } })
    expect(switchFor("Task read")?.disabled).toBe(true)
    expect(switchFor("Task all operations")?.disabled).toBe(true)
  })

  it("turns an operation back on from what the server holds", async () => {
    await render({ config: () => Response.json({ ...CONFIG, disabled_operations: { Task: ["delete"] } }) })
    expect(switchFor("Task delete")?.getAttribute("aria-checked")).toBe("false")
    await click(switchFor("Task delete"))
    expect(patchBody()).toEqual({ disabled_operations: {} })
  })

  it("says why a save failed and leaves the switch as the server had it", async () => {
    await render()
    const base = globalThis.fetch
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
      init?.method === "PATCH" ? Response.json({ message: "model Task does not declare publish" }, { status: 400 }) : base(url, init))
    await click(switchFor("Task delete"))
    expect(container.textContent).toContain("model Task does not declare publish")
    expect(switchFor("Task delete")?.getAttribute("aria-checked")).toBe("true")
  })

})

const FUNCTION_TOOL = {
  name: "search_orders",
  description: "Find orders by customer email",
  backing: { kind: "function", function: "search-orders" },
  input: { type: "object", properties: { email: { type: "string", description: "the customer's email" } }, required: ["email"], additionalProperties: false },
  access: { kind: "logged_in" },
  read_only: true,
  destructive: false,
  confirm: false,
  max_output_bytes: 65536,
}

const SQL_TOOL = {
  ...FUNCTION_TOOL,
  name: "order_totals",
  description: "Totals per month",
  backing: { kind: "sql", function: "mcp_order_totals", args: [{ name: "year", type: "integer" }] },
  input: { type: "object", properties: { year: { type: "integer" } }, required: ["year"], additionalProperties: false },
}

const WRITING_TOOL = { ...FUNCTION_TOOL, name: "refund_order", description: "Refund", read_only: false, destructive: true, confirm: true }

const withTools = (over: Record<string, unknown> = {}): (() => Response) => () =>
  Response.json({ ...CONFIG, tools: [FUNCTION_TOOL, SQL_TOOL, WRITING_TOOL], ...over })

describe("the custom tools", () => {
  it("lists each with its backing and whether it writes", async () => {
    await render({ config: withTools() })
    const rows = [...container.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "")
    const of = (name: string): string => rows.find((r) => r.startsWith(name)) ?? ""
    expect(of("search_orders")).toContain("Function")
    expect(of("search_orders")).toContain("search-orders")
    expect(of("search_orders")).toContain("Read only")
    expect(of("order_totals")).toContain("SQL")
    expect(of("refund_order")).toContain("Writes")
  })

  it("shows nothing for custom tools when an older server sends none", async () => {
    await render()
    expect(container.textContent).not.toContain("Custom tools")
    expect(container.textContent).not.toContain("Custom tool reference")
  })

  it("switches a tool off by its own name, as the server keys it", async () => {
    await render({ config: withTools() })
    await click(switchFor("search_orders tool"))
    expect(patchBody()).toEqual({ disabled_operations: { search_orders: "all" } })
    expect(switchFor("search_orders tool")?.getAttribute("aria-checked")).toBe("false")
  })

  it("shows a tool on again when the server holds it off, and clears it", async () => {
    await render({ config: withTools({ disabled_operations: { order_totals: "all" } }) })
    expect(switchFor("order_totals tool")?.getAttribute("aria-checked")).toBe("false")
    await click(switchFor("order_totals tool"))
    expect(patchBody()).toEqual({ disabled_operations: {} })
  })

  it("greys the tool switches out when everything is off", async () => {
    await render({ config: withTools({ disabled_operations: { "*": "all" } }) })
    expect(switchFor("search_orders tool")?.disabled).toBe(true)
  })

  it("documents a tool's input schema, hints and confirmation", async () => {
    await render({ config: withTools() })
    const text = container.textContent ?? ""
    expect(text).toContain("Custom tool reference")
    expect(text).toContain("the customer's email")
    expect(text).toContain("readOnlyHint")
    expect(text).toContain("destructiveHint")
    const refund = [...container.querySelectorAll('[data-ui="card"]')].find((c) => c.textContent?.includes("Refund"))
    expect(refund?.textContent).toContain("confirm")
  })
})

describe("the connected clients", () => {
  it("lists the auth server's clients and says it cannot tell which MCP each is for", async () => {
    await render()
    expect(calls.some((c) => c.url === "http://localhost:8000/studio/proxy/auth/v1/admin/oauth/clients")).toBe(true)
    const text = container.textContent ?? ""
    expect(text).toContain("Claude Code")
    expect(text).toContain("http://localhost:33418/callback")
    expect(text).toContain("does not record which MCP")
  })

  it("asks, then revokes with a DELETE on that client", async () => {
    await render()
    const revoke = container.querySelector<HTMLButtonElement>('button[aria-label="Revoke Claude Code"]')
    await click(revoke)
    expect(calls.some((c) => c.method === "DELETE")).toBe(false)
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain("Revoke Claude Code?")
    const answer = [...container.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent === "Revoke")
    await click(answer instanceof HTMLElement ? answer : null)
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe("http://localhost:8000/studio/proxy/auth/v1/admin/oauth/clients/c-1")
  })

  it("keeps the rest of the page when the clients cannot be listed", async () => {
    await render({ clients: () => Response.json({ message: "oauth server disabled" }, { status: 404 }) })
    expect(container.textContent).toContain("Could not load clients: oauth server disabled")
    expect(switchFor("Task delete")).not.toBeNull()
  })
})
