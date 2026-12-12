import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClient, forgetRegisteredFieldKinds, registerFieldKinds, type AnyDatabase } from "../src/index.js"
import { mockFetch } from "./support/fetch-mock.js"

// get_version and diff_versions hold rows of the record's table and of its relations' tables, and diff
// holds the values a column had in each version. Their bigInt and decimal columns are read the way a REST
// read reads them: digits kept, not squeezed through a double.

const BASE = "http://localhost:18473"
const BIG = "9007199254740993"
const BIG_BEFORE = "9007199254740992"

const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

/** The answer as text, because the digits are only there before it is parsed. */
function answering(text: string): void {
  vi.stubGlobal("fetch", mockFetch(() => Promise.resolve(new Response(text, { status: 200, headers: { "content-type": "application/json" } }))))
}

beforeEach(() => {
  registerFieldKinds({
    version: 1,
    tables: { interface: { size: "bigint" }, interface_field: { weight: "numeric", big: "bigint" }, interface_detail: { big: "bigint" } },
    children: { interface: { fields: "interface_field", detail: "interface_detail" } },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  forgetRegisteredFieldKinds()
})

const VERSION = `{"version": 3, "label": "1.0.2", "status": "published", "change_summary": null, "created_at": "2026-12-12T10:00:00Z", "created_by": null,
  "data": {"id": "i1", "size": ${BIG}, "count": 3},
  "children": {
    "fields": [{"id": "f1", "weight": 12.50, "big": ${BIG}, "count": 7}],
    "detail": {"id": "d1", "big": ${BIG}}
  }}`

describe("get", () => {
  it("keeps the record's and each relation's exact columns exact, a has-one's row included", async () => {
    answering(VERSION)
    const { data, error } = await client().versions("interface").get("i1", 3)
    expect(error).toBeNull()
    expect(data?.data).toEqual({ id: "i1", size: 9007199254740993n, count: 3 })
    expect(data?.children["fields"]).toEqual([{ id: "f1", weight: "12.50", big: 9007199254740993n, count: 7 }])
    expect(data?.children["detail"]).toEqual({ id: "d1", big: 9007199254740993n })
  })

  it("reads a relation that is null, and a version with no children", async () => {
    answering(VERSION.replace(/"detail": \{[^}]*\}/, '"detail": null'))
    expect((await client().versions("interface").get("i1", 3)).data?.children["detail"]).toBeNull()
  })

  it("refuses a lossy number in a column nothing described, rather than rounding it", async () => {
    answering(VERSION.replace('"count": 3', `"total": ${BIG}`))
    const { data, error } = await client().versions("interface").get("i1", 3)
    expect(data).toBeNull()
    expect(error?.message).toContain("total")
  })
})

// A jsonb answer writes the keys of an object by length, so `to` comes before `from` before `field`.
const DIFF = `{"to": "1.0.2", "from": "1.0.0", "record_id": "i1",
  "fields": [
    {"to": ${BIG}, "from": ${BIG_BEFORE}, "field": "size"},
    {"to": 4, "from": 3, "field": "count"},
    {"to": "13", "from": "12", "field": "label"}
  ],
  "children": {
    "fields": {
      "added": [{"id": "f9", "big": ${BIG}}],
      "removed": [{"id": "f1", "weight": 12.50}],
      "changed": [{"key": {"id": "f2", "big": ${BIG}}, "fields": [{"to": 13.00, "from": 12.50, "field": "weight"}, {"to": 2, "from": 1, "field": "kind"}]}]
    }
  }}`

describe("diff", () => {
  it("keeps the values of an exact column exact, and leaves the others as numbers and text", async () => {
    answering(DIFF)
    const { data, error } = await client().versions("interface").diff("i1", "1.0.0", "1.0.2")
    expect(error).toBeNull()
    expect(data?.fields).toEqual([
      { field: "size", from: 9007199254740992n, to: 9007199254740993n },
      { field: "count", from: 3, to: 4 },
      { field: "label", from: "12", to: "13" },
    ])
  })

  it("keeps the rows added and removed, and the keys and values of the rows changed, exact", async () => {
    answering(DIFF)
    const changes = (await client().versions("interface").diff("i1", "1.0.0", "1.0.2")).data?.children["fields"]
    expect(changes?.added).toEqual([{ id: "f9", big: 9007199254740993n }])
    expect(changes?.removed).toEqual([{ id: "f1", weight: "12.50" }])
    expect(changes?.changed).toEqual([
      { key: { id: "f2", big: 9007199254740993n }, fields: [{ field: "weight", from: "12.50", to: "13.00" }, { field: "kind", from: 1, to: 2 }] },
    ])
  })

  it("leaves the versions it compares as they are: labels as text, numbers on an unlabelled model as numbers", async () => {
    answering('{"to": 3, "from": 2, "record_id": "i1", "fields": [], "children": {}}')
    const { data } = await client().versions("interface").diff("i1", 2, 3)
    expect(data).toMatchObject({ from: 2, to: 3 })
  })

  it("refuses a lossy value in a column nothing described, naming the column", async () => {
    answering(`{"to": "b", "from": "a", "record_id": "i1", "fields": [{"to": 1, "from": ${BIG}, "field": "other"}], "children": {}}`)
    const { data, error } = await client().versions("interface").diff("i1", "a", "b")
    expect(data).toBeNull()
    expect(error?.message).toContain("other")
  })
})
