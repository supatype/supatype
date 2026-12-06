import { describe, expect, it } from "vitest"
import { containsPattern, likeLiteral } from "../../src/auto/inputs/lib/search-pattern.js"
import { documentOfText, isPlainDocument, plainTextOf } from "../../src/auto/inputs/lib/rich-text-plain.js"

describe("a search text read as a LIKE pattern", () => {
  it.each([
    ["50%", String.raw`50\%`],
    ["a_b", String.raw`a\_b`],
    [String.raw`back\slash`, String.raw`back\\slash`],
    ["plain", "plain"],
  ])("escapes %s literally", (text, escaped) => {
    expect(likeLiteral(text)).toBe(escaped)
  })

  it("wraps the text so it matches anywhere in a value", () => {
    expect(containsPattern("50%")).toBe(String.raw`%50\%%`)
  })
})

describe("rich text as plain text", () => {
  const FORMATTED = { root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text: "Bold", format: 1 }] }] } }

  it("reads the words of a document, a paragraph to a line", () => {
    const doc = documentOfText("one\ntwo")
    expect(plainTextOf(doc)).toBe("one\ntwo")
  })

  it("takes a document the plain box wrote for a plain one, and a formatted one for formatted", () => {
    expect(isPlainDocument(documentOfText("one\ntwo"))).toBe(true)
    expect(isPlainDocument(FORMATTED)).toBe(false)
  })

  it("reads nothing as empty text and an empty document as plain", () => {
    expect(plainTextOf(null)).toBe("")
    expect(isPlainDocument(null)).toBe(true)
  })
})
