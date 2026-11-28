import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isJsonObject } from "@supatype/shared"
import { afterEach, describe, expect, it } from "vitest"
import { generateInsertType, generateRowType } from "../src/augmentation-generator.js"
import type { FieldAstV2 } from "../src/schema-ast-v2.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"
import { expectShape } from "./support/json.js"

// NaturalKey<T>: a typed primary key that is declared to never change. On the wire it is the same
// field as PrimaryKey<T> plus naturalKey: true.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function modelFields(body: string): Record<string, FieldAstV2> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-natural-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { Model, NaturalKey, PrimaryKey } from "@supatype/types"\n\nexport type Country = Model<{\n${body}\n}>\n`,
    "utf8",
  )
  const ast = extractSchemaAstFromTypes(schemaPath, dir)
  const model = ast?.models.find((m) => m.name === "Country")
  if (model === undefined) throw new Error("no model")
  return model.fields
}

describe("NaturalKey", () => {
  it("emits the field as PrimaryKey does, plus naturalKey", () => {
    const fields = modelFields(`  code: NaturalKey<string>\n  other: PrimaryKey<string>`)
    expect(fields["code"]).toMatchObject({ primaryKey: true, required: true, naturalKey: true })
    expect(fields["other"]).toMatchObject({ primaryKey: true, required: true })
    expect(fields["other"]).not.toHaveProperty("naturalKey")
    const { naturalKey: _drop, ...rest } = expectShape(fields["code"], isJsonObject)
    expect(rest).toEqual(fields["other"])
  })

  it("generates the same Row and Insert shape as PrimaryKey", () => {
    const fields = modelFields(`  code: NaturalKey<string>\n  name: string`)
    const plain = modelFields(`  code: PrimaryKey<string>\n  name: string`)
    expect(generateRowType(fields)).toEqual(generateRowType(plain))
    expect(generateInsertType(fields)).toEqual(generateInsertType(plain))
    expect(generateInsertType(fields)).toContain("code: string")
  })
})
