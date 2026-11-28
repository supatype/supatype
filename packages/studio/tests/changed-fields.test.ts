import { describe, expect, it } from "vitest"
import { changedFields, sameValue } from "../src/lib/changedFields.js"

describe("sameValue", () => {
  it("reads JSON structurally, key order aside", () => {
    expect(sameValue({ a: [1, { b: 2 }], c: null }, { c: null, a: [1, { b: 2 }] })).toBe(true)
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false)
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(sameValue([], {})).toBe(false)
  })

  it("keeps a number and its string apart", () => {
    expect(sameValue(1.5, "1.5")).toBe(false)
  })
})

describe("changedFields", () => {
  it("returns only the entries that moved", () => {
    expect(changedFields({ a: "x", b: 1 }, { a: "x", b: 2 })).toEqual({ b: 2 })
  })

  it("returns nothing when every value is deep-equal", () => {
    expect(changedFields({ doc: { a: [1, 2] }, t: ["x"] }, { doc: { a: [1, 2] }, t: ["x"] })).toEqual({})
  })

  it("sends a value set back to null, and treats a missing key as null", () => {
    expect(changedFields({ a: "x", b: null }, { a: null, b: null, c: null })).toEqual({ a: null })
  })
})
