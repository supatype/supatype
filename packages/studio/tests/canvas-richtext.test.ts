import { describe, expect, it } from "vitest"
import {
  blockAddMessage,
  blockDeleteMessage,
  blockSelectMessage,
  fieldInputMessage,
  insertAtMessage,
  type BlockPath,
} from "@supatype/client/bindings"
import { addableTypes, effectOf, insertEffect, selectionLive, type CanvasContext } from "../src/lib/canvas-actions.js"
import { rootChildrenOf, testField } from "./support.js"

const CALLOUT = { name: "callout", label: "Callout", fields: [testField({ name: "text", label: "Text" }), testField({ name: "note", label: "Note", widget: "richtext" })] }
const ARTICLE = testField({ name: "article", widget: "richtext", options: { blockTypes: [CALLOUT] } })
const LOCALIZED = testField({ name: "lede", widget: "richtext", localized: true, options: { blockTypes: [CALLOUT] } })
const TITLE = testField({ name: "title" })
const COUNT = testField({ name: "count", widget: "number" })
const LOCKED = testField({ name: "slug", readOnly: true })
const SECTION = { name: "section", label: "Section", fields: [testField({ name: "heading", label: "Heading" }), testField({ name: "body", label: "Body", widget: "richtext", options: { blockTypes: [CALLOUT] } })] }
const SECTIONS = testField({ name: "sections", widget: "blocks", options: { blockTypes: [SECTION] } })

const paragraph = { type: "paragraph", version: 1, children: [] }
const node = (text: string) => ({ type: "supatype-block", version: 1, block: { type: "callout", data: { text } } })
const documentOf = (...children: unknown[]) => ({ root: { type: "root", version: 1, children } })
const at = (field: string, n: number): BlockPath => [{ field, node: n }]
const inSection = (index: number, n: number): BlockPath => [{ field: "sections", index }, { field: "body", node: n }]

function ctx(over: Partial<CanvasContext> = {}): CanvasContext {
  return {
    fields: [ARTICLE, LOCALIZED, TITLE, COUNT, LOCKED, SECTIONS],
    values: {
      article: documentOf(paragraph, node("one"), node("two")),
      lede: { en: documentOf(node("en")), de: documentOf(node("de")) },
      title: "Home",
      count: 3,
      slug: "home",
      sections: [{ type: "section", data: { heading: "A", body: documentOf(paragraph, node("inner")) } }],
    },
    locale: "en",
    canWrite: true,
    ...over,
  }
}

describe("field-input, plain text", () => {
  it("sets a top level string field and leaves the selection alone", () => {
    expect(effectOf(fieldInputMessage("title", "Away"), ctx())).toEqual({ kind: "change", field: "title", value: "Away", select: "keep" })
  })

  it("sets a block sub-field at path + sub", () => {
    const effect = effectOf(fieldInputMessage("sections", "Z", { path: [{ field: "sections", index: 0 }], sub: "heading" }), ctx())
    expect(effect).toMatchObject({ kind: "change", field: "sections", value: [{ type: "section", data: { heading: "Z" } }] })
  })

  it("sets a localized field under the current locale only", () => {
    const localized = testField({ name: "title", localized: true })
    const effect = effectOf(fieldInputMessage("title", "Hallo"), ctx({ fields: [localized], values: { title: { en: "Hi", de: "Alt" } }, locale: "de" }))
    expect(effect).toMatchObject({ value: { en: "Hi", de: "Hallo" } })
  })

  it("refuses an unknown field, a read-only one, a number field, and a path without its sub", () => {
    for (const m of [
      fieldInputMessage("nope", "x"),
      fieldInputMessage("slug", "x"),
      fieldInputMessage("count", "x"),
      fieldInputMessage("sections", "x", { path: [{ field: "sections", index: 0 }], sub: "missing" }),
      fieldInputMessage("sections", "x", { path: [{ field: "sections", index: 4 }], sub: "heading" }),
    ]) expect(effectOf(m, ctx())).toBeNull()
  })

  it("refuses an object for a string field and a string for a rich text field", () => {
    expect(effectOf(fieldInputMessage("title", documentOf()), ctx())).toBeNull()
    expect(effectOf(fieldInputMessage("article", "plain"), ctx())).toBeNull()
  })

  it("refuses every write from a reader", () => {
    expect(effectOf(fieldInputMessage("title", "Away"), ctx({ canWrite: false }))).toBeNull()
  })
})

describe("field-input, rich text", () => {
  it("accepts a Lexical document for a rich text field, and for a block's rich text sub-field", () => {
    const next = documentOf(paragraph)
    expect(effectOf(fieldInputMessage("article", next), ctx())).toEqual({ kind: "change", field: "article", value: next, select: "keep" })
    const sub = effectOf(fieldInputMessage("sections", next, { path: [{ field: "sections", index: 0 }], sub: "body" }), ctx())
    expect(sub).toMatchObject({ value: [{ data: { heading: "A", body: next } }] })
  })

  it("writes a localized document under the current locale", () => {
    const next = documentOf(paragraph)
    expect(effectOf(fieldInputMessage("lede", next), ctx({ locale: "de" }))).toMatchObject({ value: { en: documentOf(node("en")), de: next } })
  })

  it("refuses an object that is not a document, or is a megabyte or more", () => {
    expect(effectOf(fieldInputMessage("article", { root: { type: "paragraph" } }), ctx())).toBeNull()
    expect(effectOf(fieldInputMessage("article", { nothing: true }), ctx())).toBeNull()
    expect(effectOf(fieldInputMessage("article", { root: { type: "root", children: [{ text: "x".repeat(1024 * 1024) }] } }), ctx())).toBeNull()
  })

  it("refuses a document for a block's text sub-field", () => {
    expect(effectOf(fieldInputMessage("sections", documentOf(), { path: [{ field: "sections", index: 0 }], sub: "heading" }), ctx())).toBeNull()
  })

  it("writes into a block node of the document, and into one of a rich text field inside a block", () => {
    const top = effectOf(fieldInputMessage("article", "Edited", { path: at("article", 1), sub: "text" }), ctx())
    expect(top).toMatchObject({ field: "article", value: { root: { children: [paragraph, { block: { data: { text: "Edited" } } }, node("two")] } } })
    const nested = effectOf(fieldInputMessage("sections", "Deep", { path: inSection(0, 1), sub: "text" }), ctx())
    expect(nested).toMatchObject({ field: "sections", value: [{ data: { heading: "A", body: { root: { children: [paragraph, { block: { data: { text: "Deep" } } }] } } } }] })
  })
})

describe("block-select with a node step", () => {
  it("selects a block node at the root of a document, or of one inside a block", () => {
    expect(effectOf(blockSelectMessage("article", at("article", 1)), ctx())).toEqual({ kind: "select", selection: { field: "article", path: at("article", 1) } })
    expect(effectOf(blockSelectMessage("sections", inSection(0, 1)), ctx())).toEqual({ kind: "select", selection: { field: "sections", path: inSection(0, 1) } })
  })

  it("refuses a child that is not a block, a missing one, and a block that is not there", () => {
    expect(effectOf(blockSelectMessage("article", at("article", 0)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("article", at("article", 9)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("sections", inSection(3, 1)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("title", at("title", 0)), ctx())).toBeNull()
  })

  it("reads a localized document in the current locale", () => {
    expect(effectOf(blockSelectMessage("lede", at("lede", 0)), ctx({ locale: "de" }))).not.toBeNull()
    expect(effectOf(blockSelectMessage("lede", at("lede", 0)), ctx({ locale: "fr" }))).toBeNull()
  })

  it("is live while the node is there and not once it is gone", () => {
    const selection = { field: "article", path: at("article", 2) }
    expect(selectionLive(selection, ctx())).toBe(true)
    expect(selectionLive(selection, ctx({ values: { article: documentOf(paragraph) } }))).toBe(false)
  })

  it("does not let a page move, copy or delete a node", () => {
    expect(effectOf(blockDeleteMessage("article", at("article", 1)), ctx())).toBeNull()
  })
})

describe("insert-at", () => {
  it("asks for a block at a position among a document's nodes, with the page's point", () => {
    expect(effectOf(insertAtMessage("article", at("article", 2), 40, 12), ctx())).toEqual({ kind: "add", field: "article", at: at("article", 2), point: { x: 40, y: 12 } })
    expect(effectOf(insertAtMessage("article", at("article", 3), 1, 2), ctx())).not.toBeNull()
    expect(effectOf(insertAtMessage("sections", inSection(0, 2), 1, 2), ctx())).not.toBeNull()
    expect(effectOf(blockAddMessage("article", at("article", 0)), ctx())).toEqual({ kind: "add", field: "article", at: at("article", 0) })
  })

  it("asks for a blocks field's position too, carrying the point", () => {
    expect(effectOf(insertAtMessage("sections", [{ field: "sections", index: 1 }], 5, 6), ctx())).toEqual({ kind: "add", field: "sections", at: [{ field: "sections", index: 1 }], point: { x: 5, y: 6 } })
  })

  it("refuses a position past the end, an unknown field, and a reader", () => {
    expect(effectOf(insertAtMessage("article", at("article", 4), 1, 2), ctx())).toBeNull()
    expect(effectOf(insertAtMessage("nope", at("nope", 0), 1, 2), ctx())).toBeNull()
    expect(effectOf(insertAtMessage("article", at("article", 0), 1, 2), ctx({ canWrite: false }))).toBeNull()
  })

  it("lists the field's own block types, for a document and for one inside a block", () => {
    expect(addableTypes(ctx(), { field: "article", at: at("article", 0) }).map((t) => t.name)).toEqual(["callout"])
    expect(addableTypes(ctx(), { field: "sections", at: inSection(0, 0) }).map((t) => t.name)).toEqual(["callout"])
    expect(addableTypes(ctx(), { field: "article", at: at("article", 99) }).map((t) => t.name)).toEqual(["callout"])
  })

  it("inserts a block node at the position and selects it", () => {
    const effect = insertEffect(ctx(), { field: "article", at: at("article", 1) }, "callout")
    expect(effect).toMatchObject({ kind: "change", field: "article", select: at("article", 1) })
    const children = rootChildrenOf(effect?.kind === "change" ? effect.value : null)
    expect(children).toHaveLength(4)
    expect(children[1]).toEqual({ type: "supatype-block", version: 1, block: { type: "callout", data: {} } })
  })

  it("inserts into the document of a rich text field inside a block", () => {
    const effect = insertEffect(ctx(), { field: "sections", at: inSection(0, 0) }, "callout")
    expect(effect).toMatchObject({ select: inSection(0, 0), value: [{ data: { heading: "A", body: { root: { children: [{ type: "supatype-block" }, paragraph, node("inner")] } } } }] })
  })

  it("starts a document for a language that has none", () => {
    const effect = insertEffect(ctx({ locale: "fr" }), { field: "lede", at: at("lede", 0) }, "callout")
    expect(effect).toMatchObject({ value: { en: documentOf(node("en")), fr: { root: { type: "root", children: [{ type: "supatype-block" }] } } } })
  })
})
