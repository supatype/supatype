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

function item(source: string): string {
  return `export type Item = Model<${FIELDS}, { access: { read: Public }; source: ${source} }>`
}

const GOOD = `{
  integration: "account"
  id: "id"
  version: "updated_at"
  columns: { id: "external_id"; tenant: "account"; version: "updated" }
  save: ["items/create", "items/update"]
  remove: ["items/delete"]
  map: { title: "title" }
  keep: "raw"
  refetch: { request: { method: "GET"; path: "/items/{id}.json" }; at: "item" }
}`

describe("reading a source", () => {
  it("carries every setting through, with the model name added in the manifest", () => {
    const ast = extract(item(GOOD))
    expect(ast?.models[0]?.annotations.platform["source"]).toMatchObject({
      integration: "account",
      columns: { id: "external_id", tenant: "account", version: "updated" },
      save: ["items/create", "items/update"],
      remove: ["items/delete"],
      map: { title: "title" },
      refetch: { request: { method: "GET", path: "/items/{id}.json" }, at: "item" },
    })
    const sources = manifestMaps(ast, {}).sources
    expect(sources?.["item"]).toMatchObject({ model: "Item", integration: "account", version: { path: "updated_at" } })
  })

  it("carries fromSession on the columns and on a child through to the manifest", () => {
    const withSession = GOOD.replace(
      `columns: { id: "external_id"; tenant: "account"; version: "updated" }`,
      `columns: { id: "external_id"; tenant: "account"; version: "updated"; fromSession: { title: "account_id" } }`,
    ).replace(
      `keep: "raw"`,
      `keep: "raw"; children: [{ path: "lines"; table: "item_line"; parentColumn: "item"; id: "id"; columns: { id: "id"; fromSession: { code: "account_id" } }; map: {} }]`,
    )
    const source = manifestMaps(extract(item(withSession)), {}).sources?.["item"]
    expect(source?.columns.fromSession).toEqual({ title: "account_id" })
    expect(source?.children?.[0]?.columns.fromSession).toEqual({ code: "account_id" })
  })

  it("is absent when the model has none", () => {
    const ast = extract(`export type Item = Model<${FIELDS}, { access: { read: Public } }>`)
    expect(ast?.models[0]?.annotations.platform["source"]).toBeUndefined()
    expect(manifestMaps(ast, {}).sources).toEqual({})
  })

  it("refuses a setting it cannot read, naming the key", () => {
    expect(() => extract(item(GOOD.replace(`integration: "account"`, `integration: string`)))).toThrow(/source\.integration/)
  })

  it("refuses an unreadable nested key, naming its path", () => {
    expect(() => extract(item(GOOD.replace(`at: "item"`, `at: string`)))).toThrow(/source\.refetch\.at/)
  })

  it("refuses a list entry it cannot read, naming the list", () => {
    expect(() => extract(item(GOOD.replace(`["items/delete"]`, `["items/delete", string]`)))).toThrow(/source\.remove/)
  })

  it("refuses a key that is not a setting, naming it", () => {
    expect(() => extract(item(GOOD.replace(`keep: "raw"`, `kepp: "raw"`)))).toThrow(/source\.kepp/)
  })

  it("refuses a block with a required part missing, naming it", () => {
    expect(() => extract(item(GOOD.replace(`save: ["items/create", "items/update"]`, ``)))).toThrow(/source\.save/)
  })
})
