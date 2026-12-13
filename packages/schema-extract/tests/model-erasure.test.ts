import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "../src/manifest-maps.js"
import { manifestErasure } from "../src/model-erasure.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

// `erasure` names the columns an erase may blank or delete. The server touches nothing else, so a
// name the reader cannot read must stop the push rather than leave personal data uncovered.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-erasure-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `
import type { Model, Optional, Public, UUID } from "@supatype/types"

${body}
`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const customer = (erasure: string): string => `
export type Customer = Model<{
  id: UUID
  account: string
  customer_id: string
  email: Optional<string>
  phone: Optional<string>
}, {
  tableName: "customers"
  access: { read: Public }
  erasure: ${erasure}
}>`

const erasureOf = (ast: ReturnType<typeof extractSchemaAstFromTypes>): unknown =>
  ast?.models[0]?.annotations.platform.erasure

describe("reading an erasure block", () => {
  it("carries tenant, subject and personal through to the AST", () => {
    const ast = extract(customer(`{ tenant: "account"; subject: "customer_id"; personal: ["email", "phone"] }`))
    expect(erasureOf(ast)).toEqual({ tenant: "account", subject: "customer_id", personal: ["email", "phone"] })
  })

  it("accepts a readonly tuple and drops a repeated name", () => {
    const ast = extract(customer(`{ personal: readonly ["email", "email"] }`))
    expect(erasureOf(ast)).toEqual({ personal: ["email"] })
  })

  it("emits nothing for an empty block or a model without one", () => {
    expect(erasureOf(extract(customer("{}")))).toBeUndefined()
    expect(erasureOf(extract(customer("{ personal: [] }")))).toBeUndefined()
  })
})

describe("subjectFallback (decision 38)", () => {
  it("carries the fallback column through the AST and the manifest", () => {
    const ast = extract(customer(`{ tenant: "account"; subject: "customer_id"; subjectFallback: "email"; personal: ["email"] }`))
    expect(erasureOf(ast)).toEqual({ tenant: "account", subject: "customer_id", subjectFallback: "email", personal: ["email"] })
    expect(manifestMaps(ast, {}).erasure).toEqual({
      customers: { tenant: "account", subject: "customer_id", subjectFallback: "email", personal: ["email"] },
    })
  })

  it("names a fallback column the model does not have, and one written in a form it cannot read", () => {
    expect(() => extract(customer(`{ subjectFallback: "mail" }`))).toThrow('`erasure.subjectFallback` names "mail", which is not a column of the model.')
    expect(() => extract(customer(`{ subjectFallback: ["email"] }`))).toThrow("`erasure.subjectFallback` could not be read")
  })
})

describe("refusing what it cannot read", () => {
  it("names a column the model does not have, with the setting it was written under", () => {
    expect(() => extract(customer(`{ personal: ["email", "nickname"] }`))).toThrow(
      'Model "Customer": `erasure.personal` names "nickname", which is not a column of the model.',
    )
    expect(() => extract(customer(`{ tenant: "store" }`))).toThrow("`erasure.tenant` names \"store\"")
    expect(() => extract(customer(`{ subject: "buyer" }`))).toThrow("`erasure.subject` names \"buyer\"")
  })

  it("names a key that is not a setting", () => {
    expect(() => extract(customer(`{ personel: ["email"] }`))).toThrow("`erasure.personel` is not a setting of `erasure`")
  })

  it("names a setting written in a form it cannot read", () => {
    expect(() => extract(customer(`{ personal: "email" }`))).toThrow("`erasure.personal` could not be read")
    expect(() => extract(customer(`{ personal: string[] }`))).toThrow("`erasure.personal` could not be read")
    expect(() => extract(customer(`{ tenant: string }`))).toThrow("`erasure.tenant` could not be read")
    expect(() => extract(customer(`{ subject: ["customer_id"] }`))).toThrow("`erasure.subject` could not be read")
    expect(() => extract(customer(`string`))).toThrow("`erasure` could not be read")
  })

  it("refuses the tenant column among the personal ones", () => {
    expect(() => extract(customer(`{ tenant: "account"; personal: ["account"] }`))).toThrow("lists the tenant column \"account\"")
  })
})

describe("the erasure manifest map", () => {
  it("is keyed by table", () => {
    const ast = extract(customer(`{ tenant: "account"; subject: "customer_id"; personal: ["email"] }`))
    const maps = manifestMaps(ast, {})
    expect(maps.erasure).toEqual({ customers: { tenant: "account", subject: "customer_id", personal: ["email"] } })
  })

  it("is empty for a schema with no declaration, so the key is removed", () => {
    const ast = extract(`
export type Post = Model<{ id: UUID; title: string }, { access: { read: Public } }>`)
    expect(manifestMaps(ast, {}).erasure).toEqual({})
  })

  it("skips a model with no table name and ignores a personal list that is not strings", () => {
    const noTable = { name: "A", fields: {}, annotations: { platform: { erasure: { personal: ["a"] } } } }
    const odd = { name: "B", fields: {}, annotations: { db: { tableName: "bs" }, platform: { erasure: { personal: [1, "x"], tenant: 3 } } } }
    expect(manifestErasure({ models: [noTable, odd] })).toEqual({ bs: { personal: ["x"] } })
  })
})
