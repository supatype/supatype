import { describe, expect, it } from "vitest"
import { documentAt, placeholderText, plainText } from "../src/rich-text/live-value.js"
import { doc, live } from "./rich-text-fixtures.js"

describe("documentAt", () => {
  it("reads a top-level rich text field", () => {
    const body = doc("hello")
    expect(documentAt(live({ body }), { field: "body" })).toBe(body)
  })

  it("reads a rich text sub-field of a block, through the path", () => {
    const text = doc("in a block")
    const data = { sections: [{ type: "a", data: {} }, { type: "b", data: { body: text } }] }
    const loc = { field: "sections", path: [{ field: "sections", index: 1 }], sub: "body" }
    expect(documentAt(live(data), loc)).toBe(text)
  })

  it("reads through a nested block list", () => {
    const text = doc("deep")
    const data = { sections: [{ type: "a", data: { items: [{ type: "b", data: { body: text } }] } }] }
    const path = [{ field: "sections", index: 0 }, { field: "items", index: 0 }]
    expect(documentAt(live(data), { field: "sections", path, sub: "body" })).toBe(text)
  })

  it("picks the editing language and does not fall back to another", () => {
    const body = { en: doc("hello"), fr: doc("bonjour") }
    expect(documentAt(live({ body }, "fr", "en"), { field: "body" })).toBe(body.fr)
    expect(documentAt(live({ body }, "de", "en"), { field: "body" })).toBeNull()
  })

  it("is null for a missing field, a missing block, a node step in the middle, or anything that is not a document", () => {
    expect(documentAt(live({}), { field: "body" })).toBeNull()
    expect(documentAt(live({ sections: [] }), { field: "sections", path: [{ field: "sections", index: 3 }], sub: "body" })).toBeNull()
    expect(documentAt(live({ sections: [{ type: "a", data: { body: doc("x") } }] }), { field: "sections", path: [{ field: "sections", node: 0 }], sub: "body" })).toBeNull()
    expect(documentAt(live({ body: "plain" }), { field: "body" })).toBeNull()
    expect(documentAt(live({ body: { root: { type: "paragraph" } } }), { field: "body" })).toBeNull()
  })
})

describe("placeholderText", () => {
  const body = { en: doc("Hello", "world"), fr: doc("") }
  it("is the default language's text while the translation is empty", () => {
    expect(placeholderText(live({ body }, "fr", "en"), { field: "body" })).toBe("Hello\nworld")
  })
  it("is empty once the translation has text, or when editing the default language", () => {
    expect(placeholderText(live({ body: { ...body, fr: doc("Salut") } }, "fr", "en"), { field: "body" })).toBe("")
    expect(placeholderText(live({ body }, "en", "en"), { field: "body" })).toBe("")
    expect(placeholderText(live({ body }, null, null), { field: "body" })).toBe("")
  })
})

describe("plainText", () => {
  it("joins text runs and puts a newline between top-level blocks", () => {
    expect(plainText(doc("a", "b"))).toBe("a\nb")
    expect(plainText("nope")).toBe("")
  })
})
