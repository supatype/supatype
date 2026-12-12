import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClient, forgetRegisteredFieldKinds, registerFieldKinds, type AnyDatabase } from "../src/index.js"
import { mockFetch } from "./support/fetch-mock.js"

// A nested answer holds the parent row and the rows of each relation. Their bigInt and decimal columns
// are read the way a REST read reads them: digits kept, not squeezed through a double.

const BASE = "http://localhost:18473"
const BIG = "9007199254740993"

const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

/** The answer as text, because the digits are only there before it is parsed. */
function answering(text: string): void {
  vi.stubGlobal("fetch", mockFetch(() => Promise.resolve(new Response(text, { status: 200, headers: { "content-type": "application/json" } }))))
}

const ANSWER = `{
  "record": {"id": "i1", "size": ${BIG}, "count": 3},
  "children": {
    "fields": {
      "created": [{"id": "f1", "weight": 12.50, "big": ${BIG}, "count": ${BIG.length}}],
      "updated": [{"id": "f2", "weight": 0.10, "big": 5}],
      "deleted": [{"id": "f3"}]
    }
  }
}`

const write = () => client().nested("interface").create({ record: {}, children: { fields: { create: [{}] } } })

beforeEach(() => {
  registerFieldKinds({
    version: 1,
    tables: { interface: { size: "bigint" }, interface_field: { weight: "numeric", big: "bigint" } },
    children: { interface: { fields: "interface_field" } },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  forgetRegisteredFieldKinds()
})

describe("a nested answer's exact columns", () => {
  it("keeps the parent's bigInt exact, and leaves its other numbers alone", async () => {
    answering(ANSWER)
    const { data, error } = await write()
    expect(error).toBeNull()
    expect(data?.record).toEqual({ id: "i1", size: 9007199254740993n, count: 3 })
  })

  it("keeps each child row's bigInt and decimal exact, as its own table registered them", async () => {
    answering(ANSWER)
    const { data } = await write()
    expect(data?.children["fields"]?.created).toEqual([{ id: "f1", weight: "12.50", big: 9007199254740993n, count: 16 }])
    expect(data?.children["fields"]?.updated).toEqual([{ id: "f2", weight: "0.10", big: 5n }])
    expect(data?.children["fields"]?.deleted).toEqual([{ id: "f3" }])
  })

  it("does not read the parent's columns into a child row of the same name", async () => {
    registerFieldKinds({
      version: 1,
      tables: { interface: { count: "bigint" }, interface_field: {} },
      children: { interface: { fields: "interface_field" } },
    })
    answering('{"record":{"id":"i1","count":7},"children":{"fields":{"created":[{"id":"f1","count":7}],"updated":[],"deleted":[]}}}')
    const { data } = await write()
    expect(data?.record).toEqual({ id: "i1", count: 7n })
    expect(data?.children["fields"]?.created).toEqual([{ id: "f1", count: 7 }])
  })

  it("refuses a lossy number in a column nothing described, rather than rounding it", async () => {
    answering(`{"record":{"id":"i1"},"children":{"other":{"created":[{"id":"o1","total":${BIG}}],"updated":[],"deleted":[]}}}`)
    const { data, error } = await write()
    expect(data).toBeNull()
    expect(error?.message).toContain("total")
  })

  it("reads an answer with nothing registered, as before", async () => {
    forgetRegisteredFieldKinds()
    answering('{"record":{"id":"i1","count":3},"children":{"fields":{"created":[],"updated":[],"deleted":[]}}}')
    const { data, error } = await write()
    expect(error).toBeNull()
    expect(data?.record).toEqual({ id: "i1", count: 3 })
  })
})
