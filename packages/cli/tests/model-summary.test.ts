import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { isModelMap } from "@supatype/shared"
import { manifestMaps } from "../src/model-hooks.js"
import { manifestModels } from "@supatype/schema-extract/model-summary"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

const CONFIG: SupatypeProjectConfig = { project: { name: "t" }, database: { provider: "docker" }, server: { mode: "dev" }, app: { mode: "none" } }

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function astFor(schema: string): unknown {
  const dir = mkdtempSync(join(tmpdir(), "supatype-modelsummary-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, schema, "utf8")
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const SCHEMA = `
import type { Model, Public, RelatedTo, UUID } from "@supatype/types"

export type Team = Model<{ id: UUID; name: string }, { tableName: "teams", access: { read: Public } }>

export type PlacesOfInterest = Model<{
  id: UUID
  title: string
  team: RelatedTo<Team>
}, {
  label: "Place of Interest"
  access: { read: Public }
}>
`

describe("manifestModels", () => {
  it("summarises every model, hooked or not, keyed by model name", () => {
    const models = manifestModels(astFor(SCHEMA))
    expect(Object.keys(models).sort()).toEqual(["PlacesOfInterest", "Team"])
    expect(isModelMap(models)).toBe(true)
  })

  it("carries the model's own Studio label, and none when the schema sets none", () => {
    const models = manifestModels(astFor(SCHEMA))
    expect(models["PlacesOfInterest"]?.label).toBe("Place of Interest")
    expect(models["Team"]).not.toHaveProperty("label")
  })

  it("lists fields as the columns they are, with required said only when true", () => {
    const fields = manifestModels(astFor(SCHEMA))["PlacesOfInterest"]?.fields ?? []
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]))
    expect(Object.keys(byName)).toContain("title")
    expect(byName["title"]?.type).toEqual(expect.any(String))
    // A foreign key is named by its column, as REST carries it.
    expect(Object.keys(byName)).toContain("team_id")
    expect(Object.keys(byName)).not.toContain("team")
    for (const field of fields) {
      if ("required" in field) expect(field.required).toBe(true)
    }
  })

  it("says versions only for a model that declares them", () => {
    const ast = {
      models: [
        { name: "Doc", fields: { id: { kind: "uuid", required: true } }, options: { versions: true } },
        { name: "Note", fields: { id: { kind: "uuid", required: true } }, options: { versions: { drafts: false, keep: 5 } } },
        { name: "Plain", fields: { id: { kind: "uuid", required: true } }, options: {} },
      ],
    }
    const models = manifestModels(ast)
    expect(models["Doc"]?.versions).toBe(true)
    expect(models["Note"]?.versions).toBe(true)
    expect(models["Plain"]).not.toHaveProperty("versions")
  })

  it("leaves out an empty summary entry's empty keys, and gives nothing for a schema with no models", () => {
    expect(manifestModels({ models: [] })).toEqual({})
    expect(manifestModels({})).toEqual({})
    expect(manifestModels({ models: [{ name: "bare", fields: {} }] })).toEqual({ bare: {} })
  })

  it("rides in the manifest's maps beside tables, never inside them", () => {
    const maps = manifestMaps(astFor(SCHEMA), CONFIG)
    expect(Object.keys(maps.models).sort()).toEqual(["PlacesOfInterest", "Team"])
    expect(maps.tables).toEqual({})
  })
})

describe("manifestModels table, primaryKey and drafts", () => {
  const ast = {
    models: [
      { name: "plain", fields: { id: { kind: "uuid", required: true } }, options: {} },
      { name: "Renamed", fields: { code: { kind: "text", primaryKey: true } }, annotations: { db: { tableName: "legacy_things" } } },
      { name: "Drafty", fields: { id: { kind: "uuid" } }, options: { versions: { drafts: true } } },
      { name: "NoDrafts", fields: { id: { kind: "uuid" } }, options: { versions: { drafts: false } } },
    ],
  }

  it("leaves table, primaryKey and drafts out when each is the default", () => {
    // The table is the model name in snake_case, so a lowercase name is its own table.
    const plain = manifestModels(ast)["plain"]
    expect(plain).not.toHaveProperty("table")
    expect(plain).not.toHaveProperty("primaryKey")
    expect(plain).not.toHaveProperty("drafts")
  })

  it("names the table when it differs from the model name, and the key when it is not id", () => {
    const renamed = manifestModels(ast)["Renamed"]
    expect(renamed?.table).toBe("legacy_things")
    expect(renamed?.primaryKey).toBe("code")
  })

  it("names every key field of a composite key, in declared order, as a list", () => {
    const composite = {
      models: [{ name: "Membership", fields: { org: { kind: "uuid", primaryKey: true }, seat: { kind: "text", primaryKey: true } } }],
    }
    const models = manifestModels(composite)
    expect(models["Membership"]?.primaryKey).toEqual(["org", "seat"])
    expect(isModelMap(models)).toBe(true)
  })

  it("says drafts only for a model that keeps them", () => {
    const models = manifestModels(ast)
    expect(models["Drafty"]?.drafts).toBe(true)
    expect(models["NoDrafts"]).not.toHaveProperty("drafts")
  })
})
