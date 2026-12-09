import { describe, expect, it } from "vitest"
import { isModelKeyColumn } from "../src/link-columns.js"

describe("isModelKeyColumn", () => {
  it("accepts a column naming the key field it holds and whether another field shares it", () => {
    expect(isModelKeyColumn({ column: "membership_seat", references: "seat", shared: false })).toBe(true)
  })

  it.each([
    ["a missing flag", { column: "a", references: "b" }],
    ["a flag that is not a boolean", { column: "a", references: "b", shared: "yes" }],
    ["a column that is not text", { column: 1, references: "b", shared: true }],
    ["a missing reference", { column: "a", shared: true }],
    ["null", null],
    ["a list", []],
    ["text", "org"],
  ])("refuses %s", (_name, value) => {
    expect(isModelKeyColumn(value)).toBe(false)
  })
})
