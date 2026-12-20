import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { columnFieldsOf } from "@supatype/schema-extract/engine-columns"
import type { ExtractedSchemaAstV2, ModelAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"
import {
  assertEngineSupportsSchema,
  ENGINE_MIN_FOR_TENANTED,
  modelsRequiringTenancy,
} from "../src/engine-floor.js"
import { errorMessage } from "../src/error-message.js"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(source: string): ExtractedSchemaAstV2 {
  const dir = mkdtempSync(join(tmpdir(), "supatype-tenanted-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, source, "utf8")
  const ast = extractSchemaAstFromTypes(schemaPath, dir)
  if (ast === null) throw new Error("nothing extracted")
  return ast
}

function order(source: string): ModelAstV2 {
  const found = extract(source).models.find((m) => m.name === "Order")
  if (found === undefined) throw new Error("no model Order")
  return found
}

function extractError(source: string): string {
  try {
    extract(source)
  } catch (err: unknown) {
    return errorMessage(err)
  }
  throw new Error("the schema was accepted")
}

/** An `Order` model whose options hold `tenanted: <tenanted>`, or no `tenanted` at all. */
function schema(tenanted?: string): string {
  const option = tenanted === undefined ? "" : `tenanted: ${tenanted}`
  return `
import type { Model, UUID } from "@supatype/types"

export type Order = Model<{
  id: UUID
  handle: string
}, {
  ${option}
}>
`
}

const DEFAULTS = { column: "tenant", claim: "app_metadata.tenant" }

describe("tenanted on a model", () => {
  it("reaches the engine as a model option, with the column and claim written out", () => {
    expect(order(schema("true")).options["tenanted"]).toEqual(DEFAULTS)
  })

  it("keeps a column and claim the model names", () => {
    const options = order(schema(`{ column: "shop_id"; claim: "app_metadata.shop_id" }`)).options
    expect(options["tenanted"]).toEqual({ column: "shop_id", claim: "app_metadata.shop_id" })
  })

  it("fills in whichever of the two is left out", () => {
    expect(order(schema(`{ column: "shop" }`)).options["tenanted"]).toEqual({ ...DEFAULTS, column: "shop" })
    expect(order(schema(`{ claim: "shop" }`)).options["tenanted"]).toEqual({ ...DEFAULTS, claim: "shop" })
  })

  it("is absent from a model that does not declare it", () => {
    expect(order(schema()).options).not.toHaveProperty("tenanted")
  })

  it.each([
    ["a column that is not a column name", `{ column: "Shop-Id" }`, "tenanted.column"],
    ["a column that is not a literal", `{ column: string }`, "tenanted.column"],
    ["a claim that is not a dotted path", `{ claim: "app_metadata..tenant" }`, "tenanted.claim"],
    ["false", "false", "`true`"],
    ["something else", `"yes"`, "`true`"],
  ])("refuses %s", (_name, tenanted, expected) => {
    expect(extractError(schema(tenanted))).toContain(expected)
  })
})

describe("the tenant column in the generated types", () => {
  it("is a column of every tenanted model, filled by the database on insert", () => {
    const columns = columnFieldsOf(order(schema("true")))
    expect(columns["tenant"]).toEqual({ kind: "text", required: true, serverGenerated: true })
  })

  it("is the model's own field when it declares one", () => {
    const model = order(schema(`{ column: "handle" }`))
    expect(columnFieldsOf(model)["handle"]).toEqual(model.fields["handle"])
  })

  it("is not added to a model that is not tenanted", () => {
    expect(columnFieldsOf(order(schema()))).not.toHaveProperty("tenant")
  })
})

describe("the tenanted engine floor", () => {
  const tenanted = extract(schema("true"))
  const plain = extract(schema())

  it("names the tenanted models", () => {
    expect(modelsRequiringTenancy(tenanted)).toEqual(["Order"])
    expect(modelsRequiringTenancy(plain)).toEqual([])
  })

  it("refuses an engine that would push the model with no isolation at all", () => {
    try {
      assertEngineSupportsSchema(tenanted, "0.15.1")
      expect.unreachable("tenanted on an older engine has to be refused")
    } catch (err) {
      const message = errorMessage(err)
      expect(message).toContain("tenanted")
      expect(message).toContain(`schema-engine ${ENGINE_MIN_FOR_TENANTED} or newer`)
    }
  })

  it("allows the release itself, unpinned and local", () => {
    for (const pin of [ENGINE_MIN_FOR_TENANTED, undefined, "local"]) {
      expect(() => { assertEngineSupportsSchema(tenanted, pin) }).not.toThrow()
    }
  })

  it("names the engine release that introduced it", () => {
    expect(ENGINE_MIN_FOR_TENANTED).toBe("0.16.0")
  })
})
