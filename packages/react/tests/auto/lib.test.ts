import { describe, expect, it } from "vitest"
import { truncate } from "../../src/auto/lib/truncate.js"
import { yesNo } from "../../src/auto/lib/yes-no.js"
import { containsPattern, likeLiteral } from "../../src/auto/lib/search-pattern.js"
import { messageOf, stringOf, textOf } from "../../src/auto/lib/text.js"
import { readScalarFromRecord } from "../../src/auto/lib/read-record-scalar.js"
import { documentOfText, isPlainDocument, lexicalText, plainTextOf } from "../../src/auto/lib/rich-text-plain.js"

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

describe("all the text of a rich text document", () => {
  const NESTED = { root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text: "Hello " }, { type: "link", children: [{ type: "text", text: "world" }] }] }, { type: "paragraph", children: [{ type: "text", text: "!" }] }] } }

  it("joins every text node, in a link or a list too, with nothing between paragraphs", () => {
    expect(lexicalText(NESTED)).toBe("Hello world!")
  })

  it("reads a node as it reads a whole document, and a value that is no document as empty", () => {
    expect(lexicalText(NESTED.root)).toBe("Hello world!")
    expect(lexicalText("text")).toBe("")
    expect(lexicalText(null)).toBe("")
  })
})

describe("a record's field read as one line of text", () => {
  const DOC = { root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text: " Words " }] }] } }

  it.each([
    ["a string", { f: "a" }, "a"],
    ["a number", { f: 4 }, "4"],
    ["a big number", { f: 5n }, "5"],
    ["a date, as ISO text", { f: new Date("2026-01-02T03:04:05.000Z") }, "2026-01-02T03:04:05.000Z"],
    ["a rich text document, trimmed", { f: DOC }, "Words"],
    ["nothing", {}, ""],
    ["a plain object that is no locale map", { f: { a: 1 } }, ""],
  ])("takes %s", (_, record, text) => {
    expect(readScalarFromRecord(record, "f")).toBe(text)
  })

  it("takes the current locale's text, then the default's, as text or as a rich text document", () => {
    expect(readScalarFromRecord({ f: { fr: "bonjour", en: "hello" } }, "f", "fr", "en")).toBe("bonjour")
    expect(readScalarFromRecord({ f: { en: "hello" } }, "f", "fr", "en")).toBe("hello")
    expect(readScalarFromRecord({ f: { fr: DOC } }, "f", "fr", "en")).toBe("Words")
  })
})

describe("a value read as text", () => {
  it("textOf shows anything but nothing as its own text", () => {
    expect([textOf(null), textOf(undefined), textOf(0), textOf(false), textOf("a")]).toEqual(["", "", "0", "false", "a"])
  })

  it("stringOf keeps a string and gives nothing for any other value", () => {
    expect([stringOf("a"), stringOf(1), stringOf(null), stringOf({})]).toEqual(["a", "", "", ""])
  })

  it("messageOf gives an error's own words, and the fallback for anything else", () => {
    expect(messageOf(new Error("refused"), "failed")).toBe("refused")
    expect(messageOf("odd", "failed")).toBe("failed")
  })
})

describe("truncate", () => {
  it("leaves text that fits, and cuts text that does not to the length with one ellipsis", () => {
    expect(truncate("short", 10)).toBe("short")
    expect(truncate("exactly ten", 11)).toBe("exactly ten")
    expect(truncate("abcdefghijkl", 10)).toBe("abcdefghi…")
    expect(truncate("abcdefghijkl", 10)).toHaveLength(10)
  })

  it("does not leave a space before the ellipsis", () => {
    expect(truncate("one two three", 8)).toBe("one two…")
  })

  it("cuts nothing when there is no limit", () => {
    expect(truncate("anything at all", 0)).toBe("anything at all")
  })
})

describe("yesNo", () => {
  it("says Yes for true and No for false", () => {
    expect([yesNo(true), yesNo(false)]).toEqual(["Yes", "No"])
  })
})
