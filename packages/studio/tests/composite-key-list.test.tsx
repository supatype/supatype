// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { ListView } from "../src/views/ListView.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel, type Mounted } from "./support.js"

/**
 * A model keyed on two fields (`org` and `seat`). The list named a row by `org` alone, so deleting
 * one seat deleted every seat of the org, two rows shared one React key, and opening a row went to
 * a URL that named only the org.
 */

const MODEL = testModel({
  name: "Membership",
  label: "Membership",
  labelPlural: "Memberships",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  fields: [testField({ name: "org", label: "Org" }), testField({ name: "seat", label: "Seat" }), testField({ name: "role", label: "Role" })],
  listColumns: ["org", "seat", "role"],
})

const seats = (from: number, to: number): Array<Record<string, unknown>> =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ org: "acme", seat: String(from + i), role: `role-${String(from + i)}` }))

interface Harness extends Mounted {
  deletes: URL[]
  navigated: string[]
}

isolateEachTest()

async function render(rowsFor: (offset: number) => Array<Record<string, unknown>>): Promise<Harness> {
  const deletes: URL[] = []
  const navigated: string[] = []
  vi.stubGlobal("fetch", async (raw: string, init?: RequestInit) => {
    const url = new URL(raw)
    if (init?.method === "DELETE") {
      deletes.push(url)
      return new Response(null, { status: 204 })
    }
    const offset = Number(url.searchParams.get("offset") ?? "0")
    return Response.json(rowsFor(offset))
  })
  const view = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [MODEL] })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => undefined, locales: [], defaultLocale: "en" }}>
            <ListView model={MODEL} onNavigate={(path) => { navigated.push(path) }} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return { ...view, deletes, navigated }
}

const rowTexts = (container: HTMLElement): string[] => Array.from(container.querySelectorAll("tbody tr")).map((tr) => tr.textContent ?? "")

describe("a list of a model keyed on two fields", () => {
  it("deletes only the ticked seat, naming every key field", async () => {
    const { container, deletes } = await render(() => seats(1, 3))
    const box = container.querySelector<HTMLInputElement>("tbody tr:nth-child(2) input[type='checkbox']")
    if (!box) throw new Error("no row checkbox")
    await act(async () => box.click())
    await act(async () => button(container, "Delete selected").click())
    const dialog = container.querySelector<HTMLElement>("[role='alertdialog']")
    if (!dialog) throw new Error("no confirmation")
    await act(async () => button(dialog, "Delete").click())
    await settle()
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.searchParams.get("org")).toBe("eq.acme")
    expect(deletes[0]?.searchParams.get("seat")).toBe("eq.2")
  })

  it("ticks one seat without ticking its neighbours", async () => {
    const { container } = await render(() => seats(1, 3))
    const box = container.querySelector<HTMLInputElement>("tbody tr:nth-child(2) input[type='checkbox']")
    if (!box) throw new Error("no row checkbox")
    await act(async () => box.click())
    expect(container.textContent).toContain("1 selected")
  })

  it("shows the next page's rows, not the previous page's", async () => {
    // Rows of two orgs, so a key built from the org alone repeats within a page and differs across pages.
    const first = [...seats(1, 24), { org: "beta", seat: "1", role: "role-b1" }]
    const second = [
      { org: "beta", seat: "2", role: "role-b2" },
      { org: "beta", seat: "3", role: "role-b3" },
      { org: "acme", seat: "25", role: "role-25" },
    ]
    const { container } = await render((offset) => (offset === 0 ? first : second))
    expect(rowTexts(container)).toHaveLength(25)
    await act(async () => button(container, "Next").click())
    await settle()
    expect(rowTexts(container)).toEqual(["beta2role-b2", "beta3role-b3", "acme25role-25"])
  })

  it("opens a row at a URL that names every key field", async () => {
    const { container, navigated } = await render(() => seats(1, 3))
    const row = container.querySelector<HTMLElement>("tbody tr:nth-child(2)")
    if (!row) throw new Error("no row")
    await act(async () => row.click())
    expect(navigated).toEqual(["/models/Membership/acme/2"])
  })
})
