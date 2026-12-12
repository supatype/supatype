import { describe, expect, it } from "vitest"
import type { ErasureDecl, IntegrationMap, SourceMap, SourceSpec } from "@supatype/types"
import { assertSourcesValid, checkSources, SourceCheckError } from "../src/integrations/check.js"

// Every check in build contract 1.5 step 4 refuses its bad case, names what is wrong in the error
// text, and accepts the good one. The AST is written by hand: the checks read nothing else.

interface ModelOptions {
  indexes?: unknown[]
  erasure?: ErasureDecl
  fields?: Record<string, Record<string, unknown>>
}

const FIELDS: Record<string, Record<string, unknown>> = {
  id: { kind: "uuid", primaryKey: true },
  account: { kind: "text" },
  external_id: { kind: "text" },
  title: { kind: "text" },
  email: { kind: "text" },
  updated: { kind: "datetime" },
  raw: { kind: "json" },
}

const SOURCE_INDEX = { name: "product_source_key", fields: ["account", "external_id"], unique: true, using: "btree" }

function model(options: ModelOptions = {}): unknown {
  return {
    name: "Product",
    fields: options.fields ?? FIELDS,
    options: {},
    annotations: {
      db: { tableName: "product", indexes: options.indexes ?? [SOURCE_INDEX] },
      platform: { access: {}, ...(options.erasure !== undefined && { erasure: options.erasure }) },
    },
  }
}

const ast = (options?: ModelOptions): unknown => ({ models: [model(options)] })

function source(over: Partial<SourceSpec> = {}): SourceSpec {
  return {
    model: "Product",
    integration: "account",
    id: "id",
    columns: { id: "external_id", tenant: "account", version: "updated" },
    save: ["products/update"],
    remove: ["products/delete"],
    map: { title: "title", email: "email" },
    keep: "raw",
    ...over,
  }
}

const sources = (over?: Partial<SourceSpec>): SourceMap => ({ product: source(over) })

const integrations = (unsigned = false): IntegrationMap => ({
  account: {
    name:"account",
    events: {
      signature: { style: "hmac-base64", header: "x-sig", secret: { env: ["S"] } },
      id: { header: "x-id" },
      topic: { header: "x-topic" },
      tenant: { header: "x-tenant", ...(unsigned && { unsigned: true as const }) },
      keepHeaders: [],
      maxBytes: 1024,
    },
  },
})

const REFETCH = { request: { method: "GET" as const, path: "/p/{id}" }, at: "product" }

const errorsOf = (s: SourceMap, i: IntegrationMap, a: unknown): string[] => checkSources(s, i, a).errors

describe("a good source", () => {
  it("passes with no errors", () => {
    expect(errorsOf(sources(), integrations(), ast())).toEqual([])
  })

  it("assertSourcesValid does not throw and returns the warnings", () => {
    expect(assertSourcesValid(sources(), integrations(), ast({ erasure: { personal: ["email"] } }))).toHaveLength(1)
  })
})

describe("the integration and the columns", () => {
  it("refuses an integration that does not exist, naming it", () => {
    const errors = errorsOf(sources({ integration: "nope" }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/Product.*integration "nope"/)
  })

  it("refuses a column the model does not have, naming it", () => {
    const errors = errorsOf(sources({ columns: { id: "ext", tenant: "account" } }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/columns\.id.*"ext"/)
  })

  it("refuses a mapped column the model does not have, naming it", () => {
    const errors = errorsOf(sources({ map: { missing: "x" } }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/map.*"missing"/)
  })

  it("refuses a version column that is not a datetime or an integer", () => {
    const errors = errorsOf(sources({ columns: { id: "external_id", tenant: "account", version: "title" } }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/columns\.version.*"title".*text/)
  })

  it("accepts an integer version column", () => {
    const fields = { ...FIELDS, rev: { kind: "integer" } }
    expect(errorsOf(sources({ columns: { id: "external_id", tenant: "account", version: "rev" } }), integrations(), ast({ fields }))).toEqual([])
  })

  it("refuses a keep column that is not json", () => {
    const errors = errorsOf(sources({ keep: "title" }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/keep.*"title".*text/)
  })
})

describe("the unique index on the synced key (decision 6)", () => {
  it("refuses a model without it and names the index to add", () => {
    const errors = errorsOf(sources(), integrations(), ast({ indexes: [] }))
    expect(errors.join("\n")).toMatch(/unique index.*"account", "external_id"/)
  })

  it("refuses an index that is not unique", () => {
    const errors = errorsOf(sources(), integrations(), ast({ indexes: [{ ...SOURCE_INDEX, unique: false }] }))
    expect(errors.join("\n")).toMatch(/unique index/)
  })

  it("refuses an index on only one of the two columns", () => {
    const errors = errorsOf(sources(), integrations(), ast({ indexes: [{ ...SOURCE_INDEX, fields: ["external_id"] }] }))
    expect(errors.join("\n")).toMatch(/unique index/)
  })

  it("accepts the columns in either order", () => {
    const reversed = { ...SOURCE_INDEX, fields: ["external_id", "account"] }
    expect(errorsOf(sources(), integrations(), ast({ indexes: [reversed] }))).toEqual([])
  })

  it("wants an index on the id alone when there is no tenant column", () => {
    const noTenant = sources({ columns: { id: "external_id" } })
    expect(errorsOf(noTenant, integrations(), ast({ indexes: [] })).join("\n")).toMatch(/unique index.*"external_id"/)
    const unique = { ...FIELDS, external_id: { kind: "text", annotations: { db: { unique: true } } } }
    expect(errorsOf(noTenant, integrations(), ast({ indexes: [], fields: unique }))).toEqual([])
  })
})

describe("erasure names (decision 8)", () => {
  it("refuses a personal column the model does not have, naming it", () => {
    const errors = errorsOf(sources(), integrations(), ast({ erasure: { personal: ["raw", "phone"] } }))
    expect(errors.join("\n")).toMatch(/erasure\.personal.*"phone"/)
  })

  it("refuses an unknown tenant column and an unknown subject column", () => {
    const text = errorsOf(sources(), integrations(), ast({ erasure: { tenant: "nope", subject: "gone", personal: ["raw"] } })).join("\n")
    expect(text).toMatch(/erasure\.tenant.*"nope"/)
    expect(text).toMatch(/erasure\.subject.*"gone"/)
  })

  it("checks a model that is not synced too", () => {
    const text = errorsOf({}, integrations(), ast({ erasure: { personal: ["phone"] } })).join("\n")
    expect(text).toMatch(/erasure\.personal.*"phone"/)
  })

  it("refuses a subject whose keep column is not listed as personal", () => {
    const errors = errorsOf(sources(), integrations(), ast({ erasure: { subject: "email", personal: ["email"] } }))
    expect(errors.join("\n")).toMatch(/keep column "raw".*personal/)
  })

  it("accepts a subject whose keep column is listed", () => {
    expect(errorsOf(sources(), integrations(), ast({ erasure: { subject: "email", personal: ["email", "raw"] } }))).toEqual([])
  })
})

describe("shape.map against map (decision 9)", () => {
  it("refuses a firstCopy shape that leaves a column out, naming it", () => {
    const firstCopy = { request: { method: "GET" as const, path: "/p" }, items: "products", page: { style: "link-header" as const }, shape: { map: { title: "t" } } }
    const errors = errorsOf(sources({ firstCopy }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/firstCopy\.shape\.map.*"email"/)
  })

  it("refuses a changes shape with a column the map does not have, naming it", () => {
    const changes = { style: "updated-since" as const, request: { method: "GET" as const, path: "/p" }, items: "products", page: { style: "link-header" as const }, cursor: "updated_at", shape: { map: { title: "t", email: "e", extra: "x" } } }
    const errors = errorsOf(sources({ changes }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/changes\.shape\.map.*"extra"/)
  })

  it("refuses a refetch shape that differs", () => {
    const errors = errorsOf(sources({ refetch: { ...REFETCH, shape: { map: { title: "t" } } } }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/refetch\.shape\.map.*"email"/)
  })

  it("accepts shapes that cover the same columns, and a shape with no map", () => {
    const firstCopy = { request: { method: "GET" as const, path: "/p" }, items: "products", page: { style: "link-header" as const }, shape: { map: { title: "t", email: "e" } } }
    const refetch = { ...REFETCH, shape: { id: "pid" } }
    expect(errorsOf(sources({ firstCopy, refetch }), integrations(), ast())).toEqual([])
  })
})

describe("an unsigned tenant (decision 7)", () => {
  it("refuses a synced model with no refetch, naming the model and the integration", () => {
    const errors = errorsOf(sources(), integrations(true), ast())
    expect(errors.join("\n")).toMatch(/Product.*"account".*source\.refetch/)
  })

  it("accepts a synced model that has a refetch", () => {
    expect(errorsOf(sources({ refetch: REFETCH }), integrations(true), ast())).toEqual([])
  })

  it("does not ask for a refetch when the tenant is signed", () => {
    expect(errorsOf(sources(), integrations(false), ast())).toEqual([])
  })
})

describe("the warning about unlisted columns (decision 8)", () => {
  it("names every column not in personal except the id, tenant and version columns", () => {
    const { errors, warnings } = checkSources(sources(), integrations(), ast({ erasure: { subject: "email", personal: ["email", "raw"] } }))
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(1)
    const warning = warnings[0] ?? ""
    expect(warning).toMatch(/Product/)
    for (const column of ["id", "title"]) expect(warning).toContain(`"${column}"`)
    for (const column of ["external_id", "account", "updated", "email", "raw"]) expect(warning).not.toContain(`"${column}"`)
  })

  it("does not warn about a model with no erasure entry", () => {
    expect(checkSources(sources(), integrations(), ast()).warnings).toEqual([])
  })
})

describe("assertSourcesValid", () => {
  it("throws one error naming every problem", () => {
    const bad = sources({ integration: "nope", keep: "title" })
    let thrown: unknown
    try {
      assertSourcesValid(bad, integrations(), ast())
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(SourceCheckError)
    expect(String(thrown)).toMatch(/"nope"[\s\S]*keep/)
  })
})
