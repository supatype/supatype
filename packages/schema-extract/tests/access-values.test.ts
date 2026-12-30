import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** An order whose `create` rule is `rule`, with whatever other fields a case needs. */
function extract(rule: string, more = ""): unknown {
  const dir = mkdtempSync(join(tmpdir(), "supatype-access-values-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, `
import type { All, AuthUid, Default, Eq, In, Literal, Model, Not, Owner, Private, Rows, UUID } from "@supatype/types"
export type ShopOrder = Model<{
  id: UUID
  created_by: UUID
  status: Default<"new" | "sent", "new">
  ${more}
}, { access: { read: Private; create: ${rule}; update: Private; delete: Private } }>
`, "utf8")
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const REFUSED = 'Model "ShopOrder": an `access` rule compares "status" with "new" as if that were a column. It is one of the values of "status": write `Literal<"new">`.'

describe("a column compared with one of its own values", () => {
  it.each([
    ["on the right", `Eq<"status", "new">`],
    ["on the left", `Eq<"new", "status">`],
    ["inside All<>", `All<[Owner<"created_by">, Eq<"status", "new">]>`],
    ["inside Not<>", `Not<Eq<"status", "new">>`],
  ])("is refused, with what to write, %s", (_where, rule) => {
    expect(() => extract(rule)).toThrow(REFUSED)
  })

  it.each([
    ["a Literal", `Eq<"status", Literal<"new">>`, ""],
    ["a column of that name", `Eq<"status", "new">`, "new: string"],
    ["a name that is no value of the column", `Eq<"status", "elsewhere">`, ""],
    ["another table's columns in Rows<>", `In<"id", Rows<"seen", "order_id", Eq<"status", "new">>>`, ""],
  ])("leaves %s alone", (_what, rule, more) => {
    expect(() => extract(rule, more)).not.toThrow()
  })
})
