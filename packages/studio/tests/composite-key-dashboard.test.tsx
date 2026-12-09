// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { RecentBlock, StatsBlock } from "../src/views/Dashboard.js"
import { testClient, testConfig, testField, testModel } from "./support.js"

/**
 * A model keyed on `org` and `seat` has no `id` column: counting its rows by `select=id` answered
 * 42703 and the tile read a dash, and its recent rows linked to a URL naming only the org.
 */

const MEMBERSHIP = testModel({
  name: "Membership",
  label: "Membership",
  labelPlural: "Memberships",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  fields: [testField({ name: "org" }), testField({ name: "seat" })],
  listColumns: ["org", "seat"],
})
const CONFIG = testConfig({ models: [MEMBERSHIP] })
const LOCALE = { currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }

let root: Root | null = null
let container: HTMLElement

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
  vi.unstubAllGlobals()
})

async function mount(node: React.ReactElement): Promise<void> {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <MemoryRouter basename="/studio" initialEntries={["/studio/"]}>
        <AdminConfigContext.Provider value={CONFIG}>
          <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
            <LocaleContext.Provider value={LOCALE}>{node}</LocaleContext.Provider>
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </MemoryRouter>,
    )
  })
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}

describe("the Dashboard for a model keyed on two fields", () => {
  it("counts rows by selecting the key columns, not an id column", async () => {
    const urls: URL[] = []
    vi.stubGlobal("fetch", async (raw: string) => {
      urls.push(new URL(raw))
      return new Response("[]", { status: 206, headers: { "Content-Range": "0-0/39" } })
    })
    await mount(<StatsBlock block={{ id: "b", type: "stats", title: "Total", visible: true, model: "membership" }} />)
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every((u) => u.searchParams.get("select") === "org,seat")).toBe(true)
    expect(container.textContent).toContain("39")
  })

  it("links a recent row to a URL naming every key field", async () => {
    vi.stubGlobal("fetch", async () => Response.json([{ org: "acme", seat: "3" }]))
    await mount(<RecentBlock block={{ id: "b", type: "recent", title: "Recent", visible: true, model: "membership" }} />)
    const link = container.querySelector("li a")
    expect(link?.getAttribute("href")).toBe("/studio/models/Membership/acme/3")
    expect(link?.textContent).toBe("acme / 3")
  })
})
