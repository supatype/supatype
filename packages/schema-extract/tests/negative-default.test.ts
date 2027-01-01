import { expect, it } from "vitest"
import { extractSource } from "./support/extract.js"

it("keeps a default below zero", () => {
  const ast = extractSource(`import type { Model, UUID, Default, Int } from "@supatype/types"
export type Reading = Model<{ id: UUID; celsius: Default<Int, -5> }>`)
  expect(JSON.stringify(ast?.models[0]?.fields["celsius"])).toContain("-5")
})
