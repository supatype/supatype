import { describe, expect, it } from "vitest"
import type { ConnectionSpec, ShapeChildSpec, ErasureDecl, IntegrationMap, PageSpec, SourceMap, SourceSpec } from "@supatype/types"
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

const SOURCE_INDEX = { name: "item_source_key", fields: ["account", "external_id"], unique: true, using: "btree" }

function model(options: ModelOptions = {}): unknown {
  return {
    name: "Item",
    fields: options.fields ?? FIELDS,
    options: {},
    annotations: {
      db: { tableName: "item", indexes: options.indexes ?? [SOURCE_INDEX] },
      platform: { access: {}, ...(options.erasure !== undefined && { erasure: options.erasure }) },
    },
  }
}

const ast = (options?: ModelOptions): unknown => ({ models: [model(options)] })

const REFETCH = { request: { method: "GET" as const, path: "/p/{id}" }, at: "item" }

/** A synced model with no refetch rule: what decision 36 refuses. */
const BARE_SOURCE: SourceSpec = {
  model: "Item",
  integration: "account",
  id: "id",
  columns: { id: "external_id", tenant: "account", version: "updated" },
  save: ["items/update"],
  remove: ["items/delete"],
  map: { title: "title", email: "email" },
  keep: "raw",
}

/** A good synced model: it has the refetch rule the weekly sweep needs. */
function source(over: Partial<SourceSpec> = {}): SourceSpec {
  return { ...BARE_SOURCE, refetch: REFETCH, ...over }
}

const sources = (over?: Partial<SourceSpec>): SourceMap => ({ item: source(over) })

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
    expect(errors.join("\n")).toMatch(/Item.*integration "nope"/)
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

/** An integration whose connection session lookup produces app_metadata.account_id and app_metadata.plan. */
const withSession = (): IntegrationMap => {
  const base = integrations()
  const account = base["account"]
  if (account === undefined) throw new Error("fixture")
  const connection: ConnectionSpec = {
    obtain: "static",
    baseUrl: "https://x.example",
    apply: { header: "Authorization", format: "Bearer {key}" },
    response: { key: "", expiresIn: "", renewal: "", renewalExpiresIn: "", scopes: "" },
    session: { request: { method: "GET", path: "/me" }, claims: { "app_metadata.account_id": "me.id", "app_metadata.plan": "me.plan" } },
  }
  return { account: { ...account, connection } }
}

const fromSessionFields = { ...FIELDS, account_id: { kind: "integer" } }
const stamped = (fromSession: Record<string, string>): SourceMap =>
  sources({ columns: { id: "external_id", tenant: "account", fromSession } })

describe("fromSession (decision 37)", () => {
  it("accepts a column the model has that names a value the session lookup produces", () => {
    expect(errorsOf(stamped({ account_id: "account_id" }), withSession(), ast({ fields: fromSessionFields }))).toEqual([])
  })

  it("refuses a column the model does not have, naming it", () => {
    const errors = errorsOf(stamped({ nope: "account_id" }), withSession(), ast({ fields: fromSessionFields }))
    expect(errors.join("\n")).toMatch(/fromSession.*"nope".*not a column/)
  })

  it("refuses a value name the session lookup does not produce, naming it and what it does produce", () => {
    const errors = errorsOf(stamped({ account_id: "other" }), withSession(), ast({ fields: fromSessionFields }))
    expect(errors.join("\n")).toMatch(/fromSession.*"other".*"account_id", "plan"/)
  })

  it("refuses any value when the connection has no session lookup", () => {
    const errors = errorsOf(stamped({ account_id: "account_id" }), integrations(), ast({ fields: fromSessionFields }))
    expect(errors.join("\n")).toMatch(/fromSession.*"account_id".*no .*session/)
  })

  it("checks a child the same way, against the child table", () => {
    const child = { path: "lines", table: "line", parentColumn: "item", id: "id", columns: { id: "id", fromSession: { missing: "account_id", account_id: "gone" } }, map: {} }
    const lineModel = { name: "Line", fields: { id: { kind: "uuid", primaryKey: true }, account_id: { kind: "integer" } }, options: {}, annotations: { db: { tableName: "line" }, platform: {} } }
    const both = { models: [model({ fields: fromSessionFields }), lineModel] }
    const text = errorsOf(sources({ children: [child] }), withSession(), both).join("\n")
    expect(text).toMatch(/children.*"missing".*not a column/)
    expect(text).toMatch(/children.*"gone"/)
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
    const firstCopy = { request: { method: "GET" as const, path: "/p" }, items: "items", page: { style: "link-header" as const }, shape: { map: { title: "t" } } }
    const errors = errorsOf(sources({ firstCopy }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/firstCopy\.shape\.map.*"email"/)
  })

  it("refuses a changes shape with a column the map does not have, naming it", () => {
    const changes = { style: "updated-since" as const, request: { method: "GET" as const, path: "/p" }, items: "items", page: { style: "link-header" as const }, cursor: "updated_at", shape: { map: { title: "t", email: "e", extra: "x" } } }
    const errors = errorsOf(sources({ changes }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/changes\.shape\.map.*"extra"/)
  })

  it("refuses a refetch shape that differs", () => {
    const errors = errorsOf(sources({ refetch: { ...REFETCH, shape: { map: { title: "t" } } } }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/refetch\.shape\.map.*"email"/)
  })

  it("accepts shapes that cover the same columns, and a shape with no map", () => {
    const firstCopy = { request: { method: "GET" as const, path: "/p" }, items: "items", page: { style: "link-header" as const }, shape: { map: { title: "t", email: "e" } } }
    const refetch = { ...REFETCH, shape: { id: "pid" } }
    expect(errorsOf(sources({ firstCopy, refetch }), integrations(), ast())).toEqual([])
  })
})

describe("shape.children against source.children", () => {
  const child = { path: "lines", table: "line", parentColumn: "item", id: "id", columns: { id: "id" }, map: { qty: "quantity", name: "title" } }
  const withChild = (children: Record<string, ShapeChildSpec>): Partial<SourceSpec> => ({
    children: [child],
    refetch: { ...REFETCH, shape: { children } },
  })

  it("accepts a listed child with a path and a map of columns the child already maps", () => {
    const children = { line: { path: "lines.nodes", id: "id|tail", map: { qty: "quantity" } } }
    expect(errorsOf(sources(withChild(children)), integrations(), ast())).toEqual([])
  })

  it("refuses a table that is not one of source.children, naming it and the ones that are", () => {
    const errors = errorsOf(sources(withChild({ nope: { path: "lines" } })), integrations(), ast())
    expect(errors.join("\n")).toMatch(/refetch\.shape\.children.*"nope".*"line"/)
  })

  it("refuses a child with no path", () => {
    const errors = errorsOf(sources(withChild({ line: { path: "", id: "id" } })), integrations(), ast())
    expect(errors.join("\n")).toMatch(/refetch\.shape\.children\["line"\].*path/)
  })

  it("refuses a map key the child does not map, naming it", () => {
    const errors = errorsOf(sources(withChild({ line: { path: "lines", map: { qty: "q", ghost: "g" } } })), integrations(), ast())
    expect(errors.join("\n")).toMatch(/refetch\.shape\.children\["line"\]\.map.*"ghost"/)
  })

  it("checks a firstCopy shape the same way", () => {
    const firstCopy = { request: { method: "GET" as const, path: "/p" }, items: "items", page: { style: "link-header" as const }, shape: { children: { nope: { path: "x" } } } }
    const errors = errorsOf(sources({ children: [child], firstCopy }), integrations(), ast())
    expect(errors.join("\n")).toMatch(/firstCopy\.shape\.children.*"nope"/)
  })
})

describe("listing page styles", () => {
  const listing = (page: PageSpec): Partial<SourceSpec> => ({
    firstCopy: { request: { method: "GET", path: "/p" }, items: "items", page },
  })

  it("accepts a single-page listing with no pageInfo or variable on firstCopy", () => {
    expect(errorsOf(sources(listing({ style: "single" })), integrations(), ast())).toEqual([])
  })

  it("refuses a single-page listing on changes, naming the style and the allowed cursor styles", () => {
    const changes: Partial<SourceSpec> = {
      changes: { style: "updated-since", cursor: "updated_at", request: { method: "GET", path: "/p" }, items: "items", page: { style: "single" } },
    }
    const errors = errorsOf(sources(changes), integrations(), ast())
    expect(errors.join("\n")).toMatch(/source\.changes\.page\.style.*"single".*"graphql-cursor", "id-cursor", "link-header"/)
  })

  it("refuses extra fields on a single-page listing, naming the field", () => {
    // @ts-expect-error a single page takes no pageInfo
    const errors = errorsOf(sources(listing({ style: "single", pageInfo: "data.pageInfo" })), integrations(), ast())
    expect(errors.join("\n")).toMatch(/source\.firstCopy\.page\.pageInfo/)
  })

  it("refuses a cursor style with a missing field and an unknown style", () => {
    // @ts-expect-error graphql-cursor needs pageInfo
    const missing = errorsOf(sources(listing({ style: "graphql-cursor", variable: "after" })), integrations(), ast())
    expect(missing.join("\n")).toMatch(/source\.firstCopy\.page\.pageInfo/)
    // @ts-expect-error id-cursor needs param
    const idMissing = errorsOf(sources(listing({ style: "id-cursor" })), integrations(), ast())
    expect(idMissing.join("\n")).toMatch(/source\.firstCopy\.page\.param/)
    // @ts-expect-error offset is not a page style
    const unknown = errorsOf(sources(listing({ style: "offset" })), integrations(), ast())
    expect(unknown.join("\n")).toMatch(/source\.firstCopy\.page\.style/)
  })
})

describe("an unsigned tenant (decision 7)", () => {
  it("refuses a synced model with no refetch, naming the model, the integration and the unsigned header", () => {
    const errors = errorsOf({ item: BARE_SOURCE }, integrations(true), ast())
    expect(errors.join("\n")).toMatch(/Item.*"account".*signature does not cover.*source\.refetch/)
  })

  it("accepts a synced model that has a refetch", () => {
    expect(errorsOf(sources({ refetch: REFETCH }), integrations(true), ast())).toEqual([])
  })
})

describe("an erasure rule under an unsigned tenant (decision 38)", () => {
  const withRules = (unsigned: boolean, erasure: NonNullable<IntegrationMap[string]["erasure"]>): IntegrationMap => ({
    account: { ...integrations(unsigned)["account"]!, erasure },
  })

  it("refuses a rule with no tenant.body, naming the integration and the topic", () => {
    const rules = withRules(true, { "customers/erase": { eraseSubject: "customer.id" }, "account/erase": { eraseTenant: true, tenant: { body: "account" } } })
    const errors = errorsOf(sources(), rules, ast())
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/Integration "account".*"customers\/erase".*tenant\.body/)
  })

  it("names every topic that lacks it", () => {
    const rules = withRules(true, { a: { eraseTenant: true }, b: { removeConnection: true } })
    expect(errorsOf(sources(), rules, ast())).toHaveLength(2)
  })

  it("accepts a rule with tenant.body, and any rule when the tenant is signed", () => {
    expect(errorsOf(sources(), withRules(true, { a: { eraseTenant: true, tenant: { body: "account" } } }), ast())).toEqual([])
    expect(errorsOf(sources(), withRules(false, { a: { eraseTenant: true } }), ast())).toEqual([])
  })
})

describe("subjectFallback (decision 38)", () => {
  it("refuses a column the model lacks", () => {
    const text = errorsOf(sources(), integrations(), ast({ erasure: { subject: "email", subjectFallback: "mail", personal: ["email", "raw"] } })).join("\n")
    expect(text).toMatch(/erasure\.subjectFallback.*"mail"/)
  })

  it("accepts a column the model has", () => {
    expect(errorsOf(sources(), integrations(), ast({ erasure: { subject: "email", subjectFallback: "email", personal: ["email", "raw"] } }))).toEqual([])
  })
})

describe("a refetch rule on every synced model (decision 36)", () => {
  it("refuses a synced model with no refetch even when the tenant is signed, and says why", () => {
    const text = errorsOf({ item: BARE_SOURCE }, integrations(false), ast()).join("\n")
    expect(text).toMatch(/Model "Item".*integration "account".*source\.refetch/)
    expect(text).toMatch(/weekly sweep/)
  })

  it("reports one error, not two, when the tenant is unsigned and the refetch is missing", () => {
    expect(errorsOf({ item: BARE_SOURCE }, integrations(true), ast())).toHaveLength(1)
  })

  it("accepts a synced model that has a refetch", () => {
    expect(errorsOf(sources(), integrations(false), ast())).toEqual([])
  })
})

describe("the warning about unlisted columns (decision 8)", () => {
  it("names every column not in personal except the id, tenant and version columns", () => {
    const { errors, warnings } = checkSources(sources(), integrations(), ast({ erasure: { subject: "email", personal: ["email", "raw"] } }))
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(1)
    const warning = warnings[0] ?? ""
    expect(warning).toMatch(/Item/)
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
