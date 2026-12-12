import { describe, expect, expectTypeOf, it } from "vitest"
import {
  isErasureMap,
  isIntegrationMap,
  isSourceMap,
  type ErasureDecl,
  type IntegrationDefinition,
  type ModelMeta,
  type SourceDecl,
} from "../src/index.js"

type Fields = { id: string; shop: string }

describe("ModelMeta.source and ModelMeta.erasure", () => {
  it("are the declaration types, both optional", () => {
    expectTypeOf<ModelMeta<Fields>["source"]>().toEqualTypeOf<SourceDecl | undefined>()
    expectTypeOf<ModelMeta<Fields>["erasure"]>().toEqualTypeOf<ErasureDecl | undefined>()
  })

  it("take a version as a bare path or as a located one", () => {
    const base = { integration: "shop", id: "id", columns: { id: "id" }, save: [], remove: [], map: {} }
    expectTypeOf<typeof base & { version: "updated_at" }>().toExtend<SourceDecl>()
    expectTypeOf<typeof base & { version: { header: "X-Version" } }>().toExtend<SourceDecl>()
    expectTypeOf<typeof base & { version: 3 }>().not.toExtend<SourceDecl>()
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
    expectTypeOf<{ "app_metadata.shop": "dest" }>().toExtend<Claims>()
    expectTypeOf<{ "app_metadata.shop": 1 }>().not.toExtend<Claims>()
  })
})

describe("the manifest map guards", () => {
  it("reads an integration map by name", () => {
    expect(isIntegrationMap({ shop: { name: "shop", events: {} } })).toBe(true)
    expect(isIntegrationMap({ shop: { name: 1 } })).toBe(false)
    expect(isIntegrationMap({ shop: { name: "shop", signIn: "x" } })).toBe(false)
    expect(isIntegrationMap([])).toBe(false)
  })

  it("reads a source map by table", () => {
    const source = { model: "Order", integration: "shop", id: "id", columns: { id: "id" }, save: ["orders/create"], remove: [], map: { id: "id" } }
    expect(isSourceMap({ orders: source })).toBe(true)
    expect(isSourceMap({ orders: { ...source, map: { id: 1 } } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, save: "orders/create" } })).toBe(false)
    expect(isSourceMap({ orders: { ...source, model: undefined } })).toBe(false)
  })

  it("reads an erasure map by table", () => {
    expect(isErasureMap({ customers: { tenant: "shop", subject: "id", personal: ["email"] } })).toBe(true)
    expect(isErasureMap({ customers: { personal: [] } })).toBe(true)
    expect(isErasureMap({ customers: { personal: "email" } })).toBe(false)
    expect(isErasureMap({ customers: { subject: 1, personal: [] } })).toBe(false)
  })
})
