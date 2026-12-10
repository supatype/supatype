// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel, typeIntoField } from "./support.js"

/**
 * A model with drafts, keyed on two fields, with a many-to-many field: the junction is written with
 * the record's whole key, on create (the key comes from `create_record`'s `record_key`) and on edit.
 */

const PERKS = [{ id: "p1", name: "Parking" }, { id: "p2", name: "Lounge" }]
const PERK = testModel({ name: "perk", label: "Perk", tableName: "perk", primaryKey: "id", fields: [testField({ name: "id" }), testField({ name: "name" })] })
const PERKS_FIELD = testField({
  name: "perks",
  label: "Perks",
  widget: "multirelation",
  options: { target: "perk", cardinality: "manyToMany", junctionTable: "membership_perk", localKeys: ["org_ref", "seat_ref"], foreignKey: "perk_id", displayField: "name" },
})
const MEMBERSHIP = testModel({
  name: "membership",
  label: "Membership",
  labelPlural: "Memberships",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  primaryKeyTyped: true,
  versions: { drafts: true, keep: 20, versionsTable: "membership_versions", localizedColumns: [] },
  fields: [testField({ name: "org", label: "Org" }), testField({ name: "seat", label: "Seat" }), testField({ name: "title", label: "Title" }), PERKS_FIELD],
  listColumns: ["title"],
})
const ROW = { org: "acme", seat: "3", title: "Gold" }

interface Sent { method: string; url: URL; body: unknown }

isolateEachTest()

async function open(recordId: string | undefined): Promise<{ container: HTMLElement; sent: Sent[] }> {
  const sent: Sent[] = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    const url = new URL(input)
    const method = init?.method ?? "GET"
    sent.push({ method, url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    const last = url.pathname.split("/").at(-1)
    if (last === "create_record") return Response.json({ record_key: { org: "acme", seat: "3" } })
    if (last === "create_draft") return Response.json({})
    if (last === "membership_perk") return method === "GET" ? Response.json([{ perk_id: "p1" }]) : new Response(null, { status: 204 })
    if (last === "perk") return Response.json(PERKS)
    return last === "membership" ? Response.json(ROW) : Response.json([])
  })
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [MEMBERSHIP, PERK] })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }}>
            <EditView model={MEMBERSHIP} {...(recordId !== undefined && { recordId })} onNavigate={() => {}} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return { container, sent }
}

async function pickPerk(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, "Add…").click())
  await settle()
  const option = [...container.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent?.includes(label))
  if (!option) throw new Error(`no option ${label}`)
  await act(async () => option.click())
  await settle()
}

const junctionWrites = (sent: Sent[]): Sent[] => sent.filter((s) => s.url.pathname.endsWith("/membership_perk") && s.method !== "GET")

describe("links of a drafts model keyed on two fields", () => {
  it("writes every key column of the new record, taken from create_record's record_key", async () => {
    const { container, sent } = await open(undefined)
    await typeIntoField(container, "org", "acme")
    await typeIntoField(container, "seat", "3")
    await pickPerk(container, "Lounge")
    await act(async () => button(container, "Save draft").click())
    await settle()
    expect(sent.some((s) => s.url.pathname.endsWith("/create_record"))).toBe(true)
    expect(junctionWrites(sent).map((s) => s.body)).toEqual([[{ org_ref: "acme", seat_ref: "3", perk_id: "p2" }]])
  })

  it("reads and writes every key column of an existing record", async () => {
    const { container, sent } = await open(JSON.stringify(["acme", "3"]))
    const read = sent.find((s) => s.url.pathname.endsWith("/membership_perk") && s.method === "GET")
    expect(read?.url.searchParams.get("org_ref")).toBe("eq.acme")
    expect(read?.url.searchParams.get("seat_ref")).toBe("eq.3")
    await pickPerk(container, "Lounge")
    await act(async () => button(container, "Save draft").click())
    await settle()
    const writes = junctionWrites(sent)
    expect(writes.map((s) => s.body)).toEqual([[{ org_ref: "acme", seat_ref: "3", perk_id: "p2" }]])
    for (const write of writes) expect(JSON.stringify(write.body)).toContain("seat_ref")
  })

  it("deletes a removed link by both key columns", async () => {
    const { container, sent } = await open(JSON.stringify(["acme", "3"]))
    const remove = container.querySelector<HTMLButtonElement>("button[aria-label='Remove']")
    if (!remove) throw new Error("no linked perk to remove")
    await act(async () => remove.click())
    await act(async () => button(container, "Save draft").click())
    await settle()
    const deleted = junctionWrites(sent).find((s) => s.method === "DELETE")
    expect(deleted?.url.searchParams.get("or")).toBe('(and(org_ref.eq."acme",seat_ref.eq."3",perk_id.eq."p1"))')
  })
})
