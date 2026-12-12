import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "../src/manifest-maps.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

// `source` is read the way `mcp` is: from the meta argument as written. A key the reader cannot
// read must fail the push naming the key, because a dropped `save` or `map` entry would sync
// the wrong rows with nothing reporting it (decision 3).

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-source-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { DateTime, JSON, Model, Public, UUID } from "@supatype/types"\n\n${body}\n`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const FIELDS = `{ id: UUID; account: string; external_id: string; title: string; updated: DateTime; raw: JSON }`

function product(source: string): string {
  return `export type Product = Model<${FIELDS}, { access: { read: Public }; source: ${source} }>`
}

const GOOD = `{
  integration: "account"
  id: "id"
  version: "updated_at"
  columns: { id: "external_id"; tenant: "account"; version: "updated" }
  save: ["products/create", "products/update"]
  remove: ["products/delete"]
  map: { title: "title" }
  keep: "raw"
  refetch: { request: { method: "GET"; path: "/products/{id}.json" }; at: "product" }
}`

describe("reading a source", () => {
  it("carries every setting through, with the model name added in the manifest", () => {
    const ast = extract(product(GOOD))
    expect(ast?.models[0]?.annotations.platform["source"]).toMatchObject({
      integration: "account",
      columns: { id: "external_id", tenant: "account", version: "updated" },
      save: ["products/create", "products/update"],
      remove: ["products/delete"],
      map: { title: "title" },
      refetch: { request: { method: "GET", path: "/products/{id}.json" }, at: "product" },
    })
    const sources = manifestMaps(ast, {}).sources
    expect(sources?.["product"]).toMatchObject({ model: "Product", integration: "account", version: { path: "updated_at" } })
  })

  it("is absent when the model has none", () => {
    const ast = extract(`export type Product = Model<${FIELDS}, { access: { read: Public } }>`)
    expect(ast?.models[0]?.annotations.platform["source"]).toBeUndefined()
    expect(manifestMaps(ast, {}).sources).toEqual({})
  })

  it("refuses a setting it cannot read, naming the key", () => {
    expect(() => extract(product(GOOD.replace(`integration: "account"`, `integration: string`)))).toThrow(/source\.integration/)
  })

  it("refuses an unreadable nested key, naming its path", () => {
    expect(() => extract(product(GOOD.replace(`at: "product"`, `at: string`)))).toThrow(/source\.refetch\.at/)
  })

  it("refuses a list entry it cannot read, naming the list", () => {
    expect(() => extract(product(GOOD.replace(`["products/delete"]`, `["products/delete", string]`)))).toThrow(/source\.remove/)
  })

  it("refuses a key that is not a setting, naming it", () => {
    expect(() => extract(product(GOOD.replace(`keep: "raw"`, `kepp: "raw"`)))).toThrow(/source\.kepp/)
  })

  it("refuses a block with a required part missing, naming it", () => {
    expect(() => extract(product(GOOD.replace(`save: ["products/create", "products/update"]`, ``)))).toThrow(/source\.save/)
  })
})
