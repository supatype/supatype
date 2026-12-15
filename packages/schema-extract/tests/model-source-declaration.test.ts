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

/** GOOD with a listing under `key` whose page is `page`. */
function withListing(key: "firstCopy" | "changes", page: string): string {
  const change = key === "changes" ? `style: "updated-since"; cursor: "updated_at"; ` : ``
  return GOOD.replace(
    `refetch: { request: { method: "GET"; path: "/items/{id}.json" }; at: "item" }`,
    `refetch: { request: { method: "GET"; path: "/items/{id}.json" }; at: "item" }; ${key}: { ${change}request: { method: "GET"; path: "/items.json" }; items: "items"; page: ${page} }`,
  )
}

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

  it("accepts a single-page listing whose page has only style on firstCopy", () => {
    const sources = manifestMaps(extract(item(withListing("firstCopy", `{ style: "single" }`))), {}).sources
    expect(sources?.["item"]?.firstCopy?.page).toEqual({ style: "single" })
  })

  it("refuses a single-page listing on changes, naming the style and the allowed cursor styles", () => {
    expect(() => extract(item(withListing("changes", `{ style: "single" }`)))).toThrow(
      /source\.changes\.page\.style.*"single".*"graphql-cursor", "id-cursor", "link-header"/,
    )
  })

  it("accepts the cursor and link-header page styles with their fields", () => {
    const pages = [
      [`{ style: "link-header" }`, { style: "link-header" }],
      [`{ style: "id-cursor"; param: "cursor" }`, { style: "id-cursor", param: "cursor" }],
      [`{ style: "graphql-cursor"; pageInfo: "pageInfo"; variable: "after" }`, { style: "graphql-cursor", pageInfo: "pageInfo", variable: "after" }],
    ] as const
    for (const [page, expected] of pages) {
      expect(manifestMaps(extract(item(withListing("firstCopy", page))), {}).sources?.["item"]?.firstCopy?.page).toEqual(expected)
    }
  })

  it("refuses fields a single page style does not take, naming the field", () => {
    for (const field of [`pageInfo: "pageInfo"`, `variable: "after"`, `param: "cursor"`]) {
      expect(() => extract(item(withListing("firstCopy", `{ style: "single"; ${field} }`)))).toThrow(
        new RegExp(`source\\.firstCopy\\.page\\.${field.split(":")[0]}`),
      )
    }
  })

  it("refuses a link-header page with extra fields, naming the field", () => {
    expect(() => extract(item(withListing("firstCopy", `{ style: "link-header"; param: "cursor" }`)))).toThrow(/source\.firstCopy\.page\.param/)
  })

  it("refuses a cursor page with a missing field, naming it", () => {
    expect(() => extract(item(withListing("firstCopy", `{ style: "graphql-cursor"; variable: "after" }`)))).toThrow(/source\.firstCopy\.page\.pageInfo/)
    expect(() => extract(item(withListing("changes", `{ style: "id-cursor" }`)))).toThrow(/source\.changes\.page\.param/)
  })

  it("refuses an unknown page style and a missing page", () => {
    expect(() => extract(item(withListing("firstCopy", `{ style: "offset"; offset: "next" }`)))).toThrow(/source\.firstCopy\.page\.style/)
    expect(() => extract(item(withListing("firstCopy", `{ style: "single" }`).replace(`page: { style: "single" }`, ``)))).toThrow(/source\.firstCopy\.page/)
  })
})
