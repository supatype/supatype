// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { recordIdOf } from "../src/lib/record-key.js"
import { act, button, openRecordInfo, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"

/** The record editor of a model keyed on two fields: what it deletes, and which key fields it locks. */

const ROW = { org: "acme", seat: "3", role: "admin" }
const MODEL = testModel({
  name: "Membership",
  label: "Membership",
  labelPlural: "Memberships",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  primaryKeyTyped: true,
  fields: [testField({ name: "org", label: "Org" }), testField({ name: "seat", label: "Seat" }), testField({ name: "role", label: "Role" })],
  listColumns: ["org", "seat", "role"],
})

isolateEachTest()

async function open(): Promise<{ container: HTMLElement; deletes: URL[]; reads: URL[] }> {
  const deletes: URL[] = []
  const reads: URL[] = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    if (init?.method === "DELETE") { deletes.push(new URL(input)); return new Response(null, { status: 204 }) }
    reads.push(new URL(input))
    return Response.json(ROW)
  })
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [MODEL] })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }}>
            <EditView model={MODEL} recordId={recordIdOf(MODEL, ROW)} onNavigate={() => {}} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return { container, deletes, reads }
}

const input = (container: HTMLElement, name: string): HTMLInputElement | null => container.querySelector<HTMLInputElement>(`#field-${name}`)

describe("editing a record of a model keyed on two fields", () => {
  it("reads the record by every key field", async () => {
    const { reads } = await open()
    const read = reads.find((u) => u.pathname.endsWith("/membership"))
    expect(read?.searchParams.get("org")).toBe("eq.acme")
    expect(read?.searchParams.get("seat")).toBe("eq.3")
  })

  it("deletes the one record, naming every key field", async () => {
    const { container, deletes } = await open()
    await act(async () => button(container, "Delete").click())
    const dialog = container.querySelector<HTMLElement>("[role='alertdialog']")
    if (dialog) await act(async () => button(dialog, "Delete").click())
    await settle()
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.searchParams.get("org")).toBe("eq.acme")
    expect(deletes[0]?.searchParams.get("seat")).toBe("eq.3")
  })

  it("locks every key field, not only the first", async () => {
    const { container } = await open()
    await openRecordInfo(container)
    expect(input(container, "org")?.readOnly).toBe(true)
    expect(input(container, "seat")?.readOnly).toBe(true)
    expect(input(container, "role")?.readOnly).toBe(false)
  })
})

describe("opening a composite-key record by an id that does not fit its key", () => {
  it("asks for no record and says not found, sending no filter on blanks", async () => {
    const reads: URL[] = []
    vi.stubGlobal("fetch", async (input: string) => {
      if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
      if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
      const url = new URL(input)
      reads.push(url)
      // As PostgREST answers a filter that selects nothing, for a single-object read.
      return Response.json({ code: "PGRST116", message: "no rows" }, { status: 406 })
    })
    const { container } = await mount(
      <MemoryRouter>
        <AdminConfigContext.Provider value={testConfig({ models: [MODEL] })}>
          <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
            <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }}>
              <EditView model={MODEL} recordId="acme" onNavigate={() => {}} />
            </LocaleContext.Provider>
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </MemoryRouter>,
    )
    await settle()
    expect(container.textContent).toContain('Membership "acme" not found')
    const record = reads.filter((u) => u.pathname.endsWith("/membership"))
    expect(record.length).toBeGreaterThan(0)
    for (const url of record) {
      expect(url.searchParams.get("org")).toBe("is.null")
      expect(url.searchParams.has("seat")).toBe(false)
    }
  })
})
