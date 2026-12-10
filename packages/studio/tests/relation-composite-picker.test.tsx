// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { RelationWidget } from "../src/widgets/RelationWidget.js"
import { act, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"

/**
 * The relation picker names a record by every field of its model's key. It used to read `id`, which
 * a model keyed on anything else does not have (or has as some other column), so the options carried
 * the wrong id and the labels of picked records were looked up by `id=in.(...)`.
 */

isolateEachTest()

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })

const GADGET = testModel({ name: "gadget", tableName: "gadgets", primaryKey: "code", fields: [testField({ name: "name" })] })
const MEMBERSHIP = testModel({
  name: "membership",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  fields: [testField({ name: "name" })],
})
const CONFIG = testConfig({ models: [GADGET, MEMBERSHIP] })

const gadgetField = testField({ name: "gadget", label: "Gadget", widget: "relation", options: { target: "gadgets", displayField: "name" } })
const membershipField = testField({
  name: "membership",
  label: "Membership",
  widget: "relation",
  options: {
    target: "membership",
    cardinality: "belongsTo",
    displayField: "name",
    keyColumns: [
      { column: "org", references: "org", shared: true },
      { column: "membership_seat", references: "seat", shared: false },
    ],
  },
})

let calls: URL[] = []

function serve(): void {
  calls = []
  vi.stubGlobal("fetch", async (raw: string) => {
    const url = new URL(raw)
    calls.push(url)
    if (url.pathname.endsWith("/rest/v1/gadgets")) return Response.json([{ id: 9, code: "g-1", name: "Widget" }])
    if (url.pathname.endsWith("/rest/v1/membership")) {
      return Response.json([{ org: "o1", seat: "3", name: "Ada" }])
    }
    return Response.json([])
  })
}

async function render(config: typeof gadgetField, value: unknown, record?: Record<string, unknown>, onChange = vi.fn()) {
  serve()
  const view = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={CONFIG}>
        <AdminClientContext.Provider value={CLIENT}>
          <RelationWidget config={config} value={value} onChange={onChange} readOnly={false} {...(record !== undefined && { record })} />
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return { ...view, onChange }
}

async function pickFirst(container: HTMLElement): Promise<void> {
  await act(() => container.querySelector<HTMLElement>("[role=combobox]")?.click())
  await settle()
  await act(() => container.querySelector<HTMLElement>("[role=option]")?.click())
}

const lastRows = (table: string): URL | undefined => calls.filter((u) => u.pathname.endsWith(`/rest/v1/${table}`)).at(-1)

describe("a relation to a model keyed on something other than id", () => {
  it("names an option by the model's key, not by its id column", async () => {
    const { container, onChange } = await render(gadgetField, null)
    await pickFirst(container)
    expect(onChange).toHaveBeenCalledWith("g-1")
  })

  it("looks up the labels of picked records by the key", async () => {
    await render(gadgetField, "g-1")
    const url = lastRows("gadgets")
    expect(url?.searchParams.get("code")).toBe("in.(g-1)")
    expect(url?.searchParams.has("id")).toBe(false)
  })
})

describe("a relation to a model with a composite key", () => {
  it("orders the options by every key column", async () => {
    const { container } = await render(membershipField, null)
    await act(() => container.querySelector<HTMLElement>("[role=combobox]")?.click())
    await settle()
    expect(lastRows("membership")?.searchParams.get("order")).toBe("org.asc,seat.asc")
  })

  it("names an option by every key field", async () => {
    const { container, onChange } = await render(membershipField, null)
    await pickFirst(container)
    expect(onChange).toHaveBeenCalledWith(JSON.stringify(["o1", "3"]))
  })

  it("lists only memberships whose shared column matches the one the record holds", async () => {
    const { container } = await render(membershipField, null, { org: "o1" })
    await act(() => container.querySelector<HTMLElement>("[role=combobox]")?.click())
    await settle()
    expect(lastRows("membership")?.searchParams.get("org")).toBe("eq.o1")
  })

  it("filters on no shared column the record holds none for", async () => {
    const { container } = await render(membershipField, null, { org: "" })
    await act(() => container.querySelector<HTMLElement>("[role=combobox]")?.click())
    await settle()
    expect(lastRows("membership")?.searchParams.has("org")).toBe(false)
  })

  it("looks up the label of a picked record by every key field", async () => {
    const { container } = await render(membershipField, JSON.stringify(["o1", "3"]))
    expect(lastRows("membership")?.searchParams.get("or")).toBe('(and(org.eq."o1",seat.eq."3"))')
    expect(container.textContent).toContain("Ada")
  })
})
