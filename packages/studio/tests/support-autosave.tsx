import React, { useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import { vi } from "vitest"
import type { AdminConfig, GlobalConfig, ModelConfig } from "../src/config.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import { isJsonObject } from "../src/lib/json.js"
import { act, testClient, testConfig, testField, testModel } from "./support.js"

/** A small project over a stubbed server, on a virtual clock: what the auto save and site editing suites share. */

export const UNIT: ModelConfig = testModel({
  name: "Unit",
  label: "Unit",
  labelPlural: "Units",
  tableName: "units",
  listColumns: ["name"],
  timestamps: true,
  fields: [
    testField({ name: "id", widget: "uuid", readOnly: true }),
    testField({ name: "name", label: "Name", required: true }),
    testField({ name: "description", label: "Description" }),
    testField({ name: "notes", label: "Notes", widget: "richtext" }),
    testField({ name: "sections", label: "Sections", widget: "blocks", options: { blockTypes: [{ name: "hero", label: "Hero", fields: [testField({ name: "heading", label: "Heading" })] }] } }),
    testField({ name: "updated_at", widget: "datetime" }),
  ],
})

export const SETTINGS: GlobalConfig = {
  name: "siteSettings",
  label: "Site settings",
  tableName: "site_settings",
  apiPath: "/rest/v1/site_settings",
  fields: [testField({ name: "id", widget: "uuid" }), testField({ name: "heading", label: "Heading" }), testField({ name: "footer", label: "Footer" })],
}

export interface Write {
  method: string
  table: string
  id: string | null
  body: Record<string, unknown>
}

export interface Server {
  writes: Write[]
  rows: Map<string, Record<string, unknown>>
  /** Set to answer the next writes with a refusal. */
  refusing: boolean
  /** Set to hold writes until `release` is called. */
  holding: boolean
  release: () => void
  /** The most writes ever on their way at once. */
  most: number
  role: string
}

export function serve(): Server {
  const waiting: Array<() => void> = []
  let running = 0
  let made = 0
  const server: Server = {
    writes: [],
    rows: new Map([
      ["units/u1", { id: "u1", name: "Sea view", description: "By the sea", sections: [{ type: "hero", data: { heading: "Hello" } }], updated_at: "2026-01-01T00:00:00Z" }],
      ["units/u2", { id: "u2", name: "Garden room", description: "By the garden" }],
      ["site_settings/s1", { id: "s1", heading: "Welcome", footer: "Bye" }],
    ]),
    refusing: false,
    holding: false,
    release: () => { server.holding = false; waiting.splice(0).forEach((go) => go()) },
    most: 0,
    role: "editor",
  }
  const rowsOf = (table: string): Record<string, unknown>[] =>
    [...server.rows].filter(([key]) => key.startsWith(`${table}/`)).map(([, row]) => row)

  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.pathname.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (url.pathname.includes("/studio/auth/verify")) {
      return Response.json({ role: server.role, seesDrafts: true, permissions: { read: true, write: server.role !== "viewer" } })
    }
    const table = url.pathname.split("/rest/v1/")[1]
    if (table === undefined || (table !== "units" && table !== "site_settings")) return Response.json([])
    const id = url.searchParams.get("id")?.replace("eq.", "") ?? null
    const method = init?.method ?? "GET"
    if (method === "GET") return Response.json(rowsOf(table).filter((row) => id === null || row["id"] === id))
    const parsed: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
    const body = isJsonObject(parsed) ? parsed : {}
    server.writes.push({ method, table, id, body })
    running += 1
    server.most = Math.max(server.most, running)
    if (server.holding) await new Promise<void>((go) => waiting.push(go))
    running -= 1
    if (server.refusing) return Response.json({ code: "23514", message: "the database says no" }, { status: 400 })
    if (method === "DELETE") {
      server.rows.delete(`${table}/${id}`)
      return new Response(null, { status: 204 })
    }
    const key = `${table}/${id ?? `new${(made += 1)}`}`
    const row = { id: key.split("/")[1], ...server.rows.get(key), ...body }
    server.rows.set(key, row)
    return Response.json([row], { status: method === "POST" ? 201 : 200 })
  })
  return server
}

const ENGLISH: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => undefined }

export const CONFIG: AdminConfig = testConfig({ models: [UNIT], globals: [SETTINGS] })

export interface Mounted {
  container: HTMLDivElement
  render: (view: React.ReactElement) => Promise<void>
  unmount: () => Promise<void>
}

/** Lets every answered request and timer due now run. */
export async function settle(ms = 0): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}

export function mount(): Mounted {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  const container = document.createElement("div")
  document.body.append(container)
  let root: Root | null = createRoot(container)
  const client = testClient({ url: `http://localhost:8000/p${Math.random().toString(36).slice(2)}`, token: "t", retry: false })
  return {
    container,
    render: async (view) => {
      await act(async () => {
        root?.render(
          <MemoryRouter>
            <AdminConfigContext.Provider value={CONFIG}>
              <AdminClientContext.Provider value={client}>
                <LocaleContext.Provider value={ENGLISH}>{view}</LocaleContext.Provider>
              </AdminClientContext.Provider>
            </AdminConfigContext.Provider>
          </MemoryRouter>,
        )
      })
      await settle()
    },
    unmount: async () => {
      await act(async () => { root?.unmount() })
      root = null
      await settle()
    },
  }
}

/** Shows `children` until the returned button is pressed, to leave a view while the providers stay. */
export function Leavable({ children }: { children: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" aria-label="Toggle view" onClick={() => { setOpen(!open) }} />
      {open && children}
    </>
  )
}
