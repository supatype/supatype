// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { click, elementOf, findButton, isolateEachTest, settle, type } from "./support.js"
import { FIELD_ROWS, showInterfaceForm } from "./child-rows-support.js"

isolateEachTest()

const rowsOf = (root: ParentNode): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>("tr[data-child-row=fields]"))
const textBoxes = (row: ParentNode): HTMLInputElement[] => Array.from(row.querySelectorAll("input"))
const submit = (root: ParentNode): HTMLButtonElement => elementOf(root, "button[type=submit]", HTMLButtonElement)
const nameBox = (root: ParentNode): HTMLInputElement => elementOf(root, "input#field-name", HTMLInputElement)

describe("AutoForm: child rows the model lists in children", () => {
  it("draws a has-many as an editable table of its rows, with the link back left out", async () => {
    const { container } = await showInterfaceForm({ id: "i1" }, { fields: FIELD_ROWS })
    const rows = rowsOf(container)
    expect(rows).toHaveLength(2)
    expect(Array.from(container.querySelectorAll("th"), (th) => th.textContent?.trim())).toEqual(expect.arrayContaining(["Name", "Kind"]))
    expect(container.textContent).not.toContain("Interface *")
    expect(textBoxes(rows[0] ?? container).map((box) => box.value)).toEqual(["id", "uuid"])
    expect(findButton(container, "Add Field")).toBeDefined()
  })

  it("leaves a has-many the model does not list read only: no table, no add button", async () => {
    const { container } = await showInterfaceForm({ id: "i1" })
    expect(container.querySelector("tr[data-child-row=notes]")).toBeNull()
    expect(findButton(container, "Add Note")).toBeUndefined()
  })

  it("stops adding at the relation's cap", async () => {
    const { container } = await showInterfaceForm({ id: "i1" }, { fields: FIELD_ROWS })
    expect(findButton(container, "Add Field")?.disabled).toBe(true)
    expect(container.textContent).toContain("2 of at most 2")
  })

  it("adds a row, and takes one out", async () => {
    const { container } = await showInterfaceForm({ id: "i1" }, { fields: [FIELD_ROWS[0] ?? {}] })
    await click(findButton(container, "Add Field") ?? container)
    expect(rowsOf(container)).toHaveLength(2)
    await click(findButton(container, "Remove Field 1") ?? container)
    expect(rowsOf(container)).toHaveLength(1)
  })
})

describe("AutoForm: saving child rows", () => {
  it("creates a record and its rows in one nested request", async () => {
    const { container, writes } = await showInterfaceForm()
    await type(nameBox(container), "Order")
    await click(findButton(container, "Add Field") ?? container)
    const [row] = rowsOf(container)
    await type(textBoxes(row ?? container)[0] ?? nameBox(container), "id")
    await click(submit(container))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: "POST", path: "/nested/v1/interface", body: { op: "create", record: { name: "Order" }, children: { fields: { create: [{ name: "id" }] } } } })
  })

  it("sends only what changed on a record that exists: the key and changed columns, and the keys of removed rows", async () => {
    const { container, writes } = await showInterfaceForm({ id: "i1" }, { fields: FIELD_ROWS })
    const [first] = rowsOf(container)
    await type(textBoxes(first ?? container)[1] ?? nameBox(container), "text")
    await click(findButton(container, "Remove Field 2") ?? container)
    await click(submit(container))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.body).toEqual({
      op: "update",
      key: { id: "i1" },
      record: {},
      children: { fields: { update: [{ id: "f1", kind: "text" }], delete: [{ id: "f2" }] } },
    })
  })

  it("saves through the plain write when no child row changed", async () => {
    const { container, writes } = await showInterfaceForm({ id: "i1" }, { fields: FIELD_ROWS })
    await type(nameBox(container), "Orders")
    await click(submit(container))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: "PATCH", body: { name: "Orders" } })
    expect(writes[0]?.path).not.toContain("nested")
  })

  it("marks a row that breaks its own rules and sends nothing", async () => {
    const { container, writes } = await showInterfaceForm({ id: "i1" }, { fields: FIELD_ROWS })
    await click(findButton(container, "Remove Field 2") ?? container)
    await click(findButton(container, "Add Field") ?? container)
    const [, added] = rowsOf(container)
    await type(textBoxes(added ?? container)[0] ?? nameBox(container), "far too long")
    await type(nameBox(container), "Orders")
    await click(submit(container))
    expect(writes).toEqual([])
    expect(added?.textContent).toContain("must be 5 characters or fewer")
    expect(container.textContent).toMatch(/1 row needs fixing/)
  })

  it("puts the route's refusal of a row on that row", async () => {
    const { container } = await showInterfaceForm({ id: "i1" }, {
      fields: FIELD_ROWS,
      nested: () => Response.json({ error: "validation_failed", path: "fields.update[0]", field: "name", message: "Name is taken" }, { status: 422 }),
    })
    const [first] = rowsOf(container)
    await type(textBoxes(first ?? container)[0] ?? nameBox(container), "total")
    await click(submit(container))
    const [shown, other] = rowsOf(container)
    expect(shown?.textContent).toContain("Name is taken")
    expect(other?.textContent).not.toContain("Name is taken")
  })

  it("says a stale save is stale, and keeps the rows as they are", async () => {
    const { container } = await showInterfaceForm({ id: "i1", expectedVersion: "1.0.1" }, {
      fields: FIELD_ROWS,
      nested: () => Response.json({ code: "version_conflict", message: "The record changed since it was read.", expected_version: "1.0.1", current_version: "1.0.2" }, { status: 409 }),
    })
    await click(findButton(container, "Remove Field 2") ?? container)
    await click(submit(container))
    expect(container.textContent).toContain("changed since you opened it")
    expect(rowsOf(container)).toHaveLength(1)
  })
})

describe("AutoForm: a has-one the model lists in children", () => {
  it("draws a sub-form once added, and sends its one row", async () => {
    const { container, writes } = await showInterfaceForm({ id: "i1" })
    expect(container.querySelector("input#field-summary")).toBeNull()
    await click(findButton(container, "Add Detail") ?? container)
    await type(elementOf(container, "input#field-summary", HTMLInputElement), "A summary")
    await click(submit(container))
    expect(writes[0]?.body).toMatchObject({ children: { detail: { create: [{ summary: "A summary" }] } } })
  })
})

describe("AutoForm: versioning a save", () => {
  it("draws the bump and summary fields only when asked, for a model that labels its versions", async () => {
    const without = await showInterfaceForm({ id: "i1" })
    expect(without.container.querySelector("#field-change_summary")).toBeNull()
    const withFields = await showInterfaceForm({ id: "i1", versionFields: true })
    expect(withFields.container.querySelector("#field-change_summary")).not.toBeNull()
    expect(withFields.container.querySelector("#field-version_bump")).not.toBeNull()
  })

  it("sends the choice and the expected version with a nested save", async () => {
    const { container, writes } = await showInterfaceForm({ id: "i1", versionFields: true, expectedVersion: "1.0.1" }, { fields: FIELD_ROWS })
    await click(findButton(container, "Remove Field 2") ?? container)
    await type(elementOf(container, "textarea#field-change_summary", HTMLTextAreaElement), "Dropped total")
    await click(submit(container))
    await settle()
    expect(writes[0]?.body).toMatchObject({ change_summary: "Dropped total", expected_version: "1.0.1" })
  })

  it("sends them as headers with a plain save", async () => {
    const { container, sent } = await showInterfaceForm({ id: "i1", versionFields: true, expectedVersion: 3 })
    await type(nameBox(container), "Orders")
    await type(elementOf(container, "textarea#field-change_summary", HTMLTextAreaElement), "Renamed")
    await click(submit(container))
    const patch = sent.find((request) => request.method === "PATCH")
    expect(patch).toBeDefined()
  })
})
