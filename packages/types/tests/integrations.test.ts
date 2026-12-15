import { describe, expect, expectTypeOf, it } from "vitest"
import {
  isErasureMap,
  isIntegrationMap,
  isSourceMap,
  type ErasureDecl,
  type IntegrationDefinition,
  type ErasureRuleDecl,
  type ErasureRuleSpec,
  type ModelMeta,
  type PageSpec,
  type ShapeChildSpec,
  type ShapeSpec,
  type SignInSpec,
  type SourceDecl,
} from "../src/index.js"

type Fields = { id: string; account: string }

describe("ModelMeta.source and ModelMeta.erasure", () => {
  it("are the declaration types, both optional", () => {
    expectTypeOf<ModelMeta<Fields>["source"]>().toEqualTypeOf<SourceDecl | undefined>()
    expectTypeOf<ModelMeta<Fields>["erasure"]>().toEqualTypeOf<ErasureDecl | undefined>()
  })

  it("take a version as a bare path or as a located one", () => {
    const base = { integration: "account", id: "id", columns: { id: "id" }, save: [], remove: [], map: {} }
    expectTypeOf<typeof base & { version: "updated_at" }>().toExtend<SourceDecl>()
    expectTypeOf<typeof base & { version: { header: "X-Version" } }>().toExtend<SourceDecl>()
    expectTypeOf<typeof base & { version: 3 }>().not.toExtend<SourceDecl>()
  })
})

describe("fromSession on a source and on a child", () => {
  it("maps a column to a session value name, on the source columns and on a child", () => {
    expectTypeOf<SourceDecl["columns"]["fromSession"]>().toEqualTypeOf<Record<string, string> | undefined>()
    expectTypeOf<NonNullable<SourceDecl["children"]>[number]["columns"]["fromSession"]>().toEqualTypeOf<Record<string, string> | undefined>()
  })
})

describe("listing page styles", () => {
  it("takes a single style with no pageInfo or variable", () => {
    expectTypeOf<{ style: "single" }>().toExtend<PageSpec>()
    expectTypeOf<{ style: "link-header" }>().toExtend<PageSpec>()
    expectTypeOf<{ style: "single" }>().toExtend<NonNullable<SourceDecl["firstCopy"]>["page"]>()
  })

  it("still requires each cursor style's fields", () => {
    expectTypeOf<{ style: "graphql-cursor"; pageInfo: "p" }>().not.toExtend<PageSpec>()
    expectTypeOf<{ style: "graphql-cursor"; pageInfo: "p"; variable: "after" }>().toExtend<PageSpec>()
    expectTypeOf<{ style: "id-cursor" }>().not.toExtend<PageSpec>()
    expectTypeOf<{ style: "id-cursor"; param: "cursor" }>().toExtend<PageSpec>()
  })
})

describe("IntegrationDefinition", () => {
  it("takes a secret as env(NAME) or a pair, and refuses a literal", () => {
    type Sig = NonNullable<IntegrationDefinition["events"]>["signature"]
    expectTypeOf<{ style: "hmac-base64"; header: "X-Sig"; secret: "env(KEY)" }>().toExtend<Sig>()
    expectTypeOf<{ style: "hmac-base64"; header: "X-Sig"; secret: ["env(A)", "env(B)"] }>().toExtend<Sig>()
    expectTypeOf<{ style: "hmac-base64"; header: "X-Sig"; secret: "plain" }>().not.toExtend<Sig>()
  })

  it("takes a path as the value of each app_metadata. claim", () => {
    // A claim outside app_metadata. is not caught here (a key pattern ignores other keys); the CLI's
    // compile step refuses it by name.
    type Claims = NonNullable<NonNullable<IntegrationDefinition["signIn"]>["claims"]>
    expectTypeOf<{ "app_metadata.account": "dest" }>().toExtend<Claims>()
    expectTypeOf<{ "app_metadata.account": 1 }>().not.toExtend<Claims>()
  })

  it("takes fixed claims as literal app metadata values", () => {
    type FixedClaims = NonNullable<NonNullable<IntegrationDefinition["signIn"]>["fixedClaims"]>
    expectTypeOf<{ "app_metadata.role": "member" }>().toExtend<FixedClaims>()
    expectTypeOf<{ "app_metadata.role": 1 }>().not.toExtend<FixedClaims>()
    expectTypeOf<SignInSpec["fixedClaims"]>().toEqualTypeOf<Record<string, string> | undefined>()
  })

  it("takes an optional session lookup on a connection, with a method of GET or POST", () => {
    type Session = NonNullable<NonNullable<IntegrationDefinition["connection"]>["session"]>
    expectTypeOf<{ request: { path: "/a" }; claims: { "app_metadata.id": "a.id" } }>().toExtend<Session>()
    expectTypeOf<{ request: { method: "POST"; path: "/a"; body: { q: 1 } }; claims: { "app_metadata.id": "a.id" } }>().toExtend<Session>()
    expectTypeOf<{ request: { method: "PUT"; path: "/a" }; claims: { "app_metadata.id": "a.id" } }>().not.toExtend<Session>()
    expectTypeOf<{ request: { path: "/a" } }>().not.toExtend<Session>()
  })
})

describe("the manifest map guards", () => {
  it("reads an integration map by name", () => {
    expect(isIntegrationMap({ account: { name: "account", events: {} } })).toBe(true)
    expect(isIntegrationMap({ account: { name: 1 } })).toBe(false)
    expect(isIntegrationMap({ account: { name: "account", signIn: "x" } })).toBe(false)
    expect(isIntegrationMap([])).toBe(false)
  })

  it("reads a source map by table", () => {
    const source = { model: "Order", integration: "account", id: "id", columns: { id: "id" }, save: ["orders/create"], remove: [], map: { id: "id" } }
    expect(isSourceMap({ orders: source })).toBe(true)
    expect(isSourceMap({ orders: { ...source, map: { id: 1 } } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, save: "orders/create" } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, model: undefined } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, columns: { id: "id", fromSession: { account_id: "account_id" } } } })).toBe(true)
    expect(isSourceMap({ orders: { ...source, columns: { id: "id", fromSession: { account_id: 1 } } } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, columns: { id: "id", fromSession: "account_id" } } })).toBe(false)
  })

  it("reads an erasure map by table", () => {
    expect(isErasureMap({ customers: { tenant: "account", subject: "id", personal: ["email"] } })).toBe(true)
    expect(isErasureMap({ customers: { personal: [] } })).toBe(true)
    expect(isErasureMap({ customers: { personal: "email" } })).toBe(false)
    expect(isErasureMap({ customers: { subject: 1, personal: [] } })).toBe(false)
  })
})

describe("erasure rules that take the tenant from the body (decision 38)", () => {
  it("takes tenant, requires, forbids and, on eraseSubject only, a fallback", () => {
    const subject = { eraseSubject: "customer.id", eraseSubjectFallback: "customer.email", tenant: { body: "account" }, requires: ["customer"], forbids: ["x"] }
    expectTypeOf(subject).toExtend<ErasureRuleDecl>()
    expectTypeOf(subject).toExtend<ErasureRuleSpec>()
    expectTypeOf({ eraseTenant: true as const, tenant: { body: "account" }, forbids: ["customer"] }).toExtend<ErasureRuleDecl>()
    expectTypeOf<{ eraseTenant: true; eraseSubjectFallback: string }>().not.toExtend<ErasureRuleDecl>()
    expectTypeOf<{ removeConnection: true; eraseSubjectFallback: string }>().not.toExtend<ErasureRuleSpec>()
  })

  it("gives a model's erasure a subjectFallback column", () => {
    expectTypeOf<ErasureDecl["subjectFallback"]>().toEqualTypeOf<string | undefined>()
  })

  it("reads the four fields in an integration map and refuses the wrong shapes", () => {
    const rule = (over: Record<string, unknown>): unknown => ({ account: { name: "account", erasure: { "customers/erase": { eraseSubject: "customer.id", ...over } } } })
    expect(isIntegrationMap(rule({ tenant: { body: "account" }, requires: ["customer"], forbids: [], eraseSubjectFallback: "customer.email" }))).toBe(true)
    expect(isIntegrationMap(rule({ tenant: "account" }))).toBe(false)
    expect(isIntegrationMap(rule({ tenant: { body: 1 } }))).toBe(false)
    expect(isIntegrationMap(rule({ requires: "customer" }))).toBe(false)
    expect(isIntegrationMap(rule({ forbids: [1] }))).toBe(false)
    expect(isIntegrationMap(rule({ eraseSubjectFallback: 1 }))).toBe(false)
    expect(isIntegrationMap({ account: { name: "account", erasure: { t: "nope" } } })).toBe(false)
  })

  it("reads a source whose shape lists children, and refuses one whose children are not objects", () => {
    const base = { model: "M", integration: "a", id: "id", columns: { id: "id" }, save: [], remove: [], map: { a: "a" } }
    const refetch = (children: unknown): unknown => ({ m: { ...base, refetch: { request: { method: "GET", path: "/" }, at: "x", shape: { children } } } })
    expect(isSourceMap(refetch({ line: { path: "lines", id: "id|tail", map: { qty: "quantity" } } }))).toBe(true)
    expect(isSourceMap(refetch("nope"))).toBe(false)
    expect(isSourceMap(refetch({ line: { path: 1 } }))).toBe(false)
    expect(isSourceMap(refetch({ line: { path: "p", map: { qty: 1 } } }))).toBe(false)
  })

  it("types a shape's children by table, each with a path", () => {
    expectTypeOf<NonNullable<ShapeSpec["children"]>>().toEqualTypeOf<Record<string, ShapeChildSpec>>()
    expectTypeOf<{ id: string }>().not.toExtend<ShapeChildSpec>()
  })

  it("reads a model erasure subjectFallback", () => {
    expect(isErasureMap({ customers: { subject: "id", subjectFallback: "email", personal: [] } })).toBe(true)
    expect(isErasureMap({ customers: { subjectFallback: 1, personal: [] } })).toBe(false)
  })
})
