import { describe, expect, it, vi } from "vitest"
import { emptyRequiredFields } from "../src/lib/incomplete-draft.js"
import { normalizeAdminConfig } from "../src/lib/normalize-admin-config.js"
import {
  foreignKeyColumn,
  keyColumnsOf,
  linkColumns,
  linkValue,
  sharedFilters,
  withLinkLabels,
  withLinkValues,
} from "../src/lib/relation-link.js"
import { testClient, testField, testModel } from "./support.js"

/**
 * A relation to a model with a composite key links through one column per key field. Its value in
 * the form is the target record's id (a JSON array in key order), and everything that reads or
 * writes the link goes through `relation-link.ts`.
 */

const KEY_COLUMNS = [
  { column: "org", references: "org", shared: true },
  { column: "membership_seat", references: "seat", shared: false },
]
const membership = testField({
  name: "membership",
  widget: "relation",
  required: true,
  options: { target: "membership", cardinality: "belongsTo", keyColumns: KEY_COLUMNS },
})
const author = testField({ name: "author_id", widget: "relation", options: { target: "author", cardinality: "belongsTo", foreignKey: "author_id" } })
const assignment = testModel({ name: "assignment", tableName: "assignment", fields: [testField({ name: "org" }), membership, author] })

describe("linkColumns", () => {
  it("lists every column of a composite relation, and the one of a one-field relation", () => {
    expect(linkColumns(membership)).toEqual(["org", "membership_seat"])
    expect(linkColumns(author)).toEqual(["author_id"])
    expect(linkColumns(testField({ name: "title" }))).toEqual([])
  })
})

describe("linkValue and withLinkValues", () => {
  it("builds the target's id from the row's columns, in key order", () => {
    expect(linkValue(membership, { org: "acme", membership_seat: "7" })).toBe(JSON.stringify(["acme", "7"]))
  })

  it("is null when any column of the link is null or missing", () => {
    expect(linkValue(membership, { org: "acme", membership_seat: null })).toBeNull()
    expect(linkValue(membership, { org: "acme" })).toBeNull()
  })

  it("adds the value of each composite relation to a loaded row, and leaves the row's columns", () => {
    const row = { org: "acme", membership_seat: "7", author_id: "a1" }
    expect(withLinkValues(assignment, row)).toEqual({ ...row, membership: JSON.stringify(["acme", "7"]) })
  })
})

describe("sharedFilters", () => {
  it("filters the target by each shared column the record already holds", () => {
    expect(sharedFilters(membership, { org: "acme" })).toEqual({ org: "eq.acme" })
  })

  it("leaves out a shared column the record holds nothing in", () => {
    expect(sharedFilters(membership, { org: "" })).toEqual({})
    expect(sharedFilters(membership, { org: null })).toEqual({})
    expect(sharedFilters(membership, undefined)).toEqual({})
  })
})

describe("emptyRequiredFields over a composite relation", () => {
  it("counts a required relation missing when any owned column is blank", () => {
    const missing = emptyRequiredFields(assignment, { org: "acme", membership: null })
    expect(missing.map((f) => f.name)).toEqual(["membership"])
  })

  it("does not count it when the value is picked", () => {
    expect(emptyRequiredFields(assignment, { org: "", membership: JSON.stringify(["acme", "7"]) })).toEqual([])
  })
})

describe("the admin config the engine sends for a composite relation", () => {
  // The entry exactly as the contract spells it (section 1.5): no `foreignKey`, a `keyColumns` list.
  const entry = {
    name: "membership", label: "Membership", widget: "relation", required: false, showInList: true,
    filterable: false, sortable: false, localized: false,
    options: { target: "membership", cardinality: "belongsTo", keyColumns: KEY_COLUMNS },
  }
  const raw = {
    models: [{
      name: "Assignment", label: "Assignment", labelPlural: "Assignments", tableName: "assignment", apiPath: "/assignment",
      primaryKey: "id", fields: [entry], listColumns: [], searchFields: [], publishable: false,
    }],
    globals: [], navigation: [],
  }

  it("reaches the relation helpers whole, with no single foreign key", () => {
    const field = normalizeAdminConfig(raw).models[0]?.fields[0]
    expect(field).toBeDefined()
    expect(keyColumnsOf(field!)).toEqual(KEY_COLUMNS)
    expect(foreignKeyColumn(field!)).toBeUndefined()
  })
})

describe("withLinkLabels", () => {
  const target = testModel({
    name: "membership", tableName: "membership", primaryKey: "org", primaryKeyColumns: ["org", "seat"],
    fields: [testField({ name: "name" })],
  })

  it("reads the label of every linked record with one request, whatever the number of rows", async () => {
    const urls: URL[] = []
    vi.stubGlobal("fetch", async (raw: string) => {
      urls.push(new URL(raw))
      return Response.json([{ org: "acme", seat: "7", name: "Ada" }, { org: "acme", seat: "8", name: "Grace" }])
    })
    const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
    const rows = [
      { id: "a", org: "acme", membership_seat: "7" },
      { id: "b", org: "acme", membership_seat: "8" },
      { id: "c", org: "acme", membership_seat: "7" },
      { id: "d", org: "acme", membership_seat: null },
    ]
    const labelled = await withLinkLabels(client, [target], assignment, rows)
    expect(labelled.map((r) => r["membership"])).toEqual(["Ada", "Grace", "Ada", undefined])
    expect(urls).toHaveLength(1)
    vi.unstubAllGlobals()
  })

  it("splits a long list of ids into reads of 50, so the filter cannot outgrow a URL, and still labels every row", async () => {
    const urls: URL[] = []
    vi.stubGlobal("fetch", async (raw: string) => {
      const url = new URL(raw)
      urls.push(url)
      const seats = [...decodeURIComponent(url.search).matchAll(/seat\.eq\."(\d+)"/g)].map((m) => m[1])
      return Response.json(seats.map((seat) => ({ org: "acme", seat, name: `Member ${String(seat)}` })))
    })
    const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
    const rows = Array.from({ length: 120 }, (_, i) => ({ id: `r${String(i)}`, org: "acme", membership_seat: String(i + 1) }))
    const labelled = await withLinkLabels(client, [target], assignment, rows)
    expect(urls).toHaveLength(3)
    expect(labelled.map((r) => r["membership"])).toEqual(rows.map((r) => `Member ${r.membership_seat}`))
    vi.unstubAllGlobals()
  })

  it("returns the rows themselves when no field is a composite relation", async () => {
    const rows = [{ id: "a", author_id: "x" }]
    const plain = testModel({ name: "note", fields: [author] })
    expect(await withLinkLabels(testClient({ url: "http://localhost:8000" }), [target], plain, rows)).toBe(rows)
  })
})
