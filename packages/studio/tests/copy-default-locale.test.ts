import { describe, expect, it } from "vitest"
import { canCopyDefault, changedFieldNames, copyDefaultLocale } from "../src/lib/copy-default-locale.js"
import { isEmptyLocalizedValue } from "../src/lib/localized-field.js"
import { isRecord } from "@supatype/types/lexical"
import { testField } from "./support.js"

const PAIR = { current: "de", default: "en" }
const TITLE = testField({ name: "title", label: "Title", localized: true })
const SLUG = testField({ name: "slug", label: "Slug" })
const BODY = testField({ name: "body", label: "Body", widget: "richtext", localized: true })

describe("copyDefaultLocale", () => {
  it("copies the default language's value into the current one for every localised field", () => {
    const copy = copyDefaultLocale([TITLE, SLUG, BODY], { title: { en: "Home" }, slug: "home", body: { en: { root: { type: "root", children: [] } } } }, PAIR)
    expect(copy.data["title"]).toEqual({ en: "Home", de: "Home" })
    expect(copy.data["slug"]).toBe("home")
    expect(copy.changed).toBe(1)
    expect(copy.overwrites).toEqual([])
  })

  it("names the fields whose current value is not empty and would be replaced", () => {
    const copy = copyDefaultLocale([TITLE], { title: { en: "Home", de: "Startseite" } }, PAIR)
    expect(copy.overwrites).toEqual(["Title"])
    expect(copy.data["title"]).toEqual({ en: "Home", de: "Home" })
  })

  it("treats blank text, an empty list and an empty document as nothing to overwrite", () => {
    const emptyDoc = { root: { type: "root", children: [{ type: "paragraph", children: [] }] } }
    for (const empty of ["  ", [], emptyDoc, null]) {
      expect(copyDefaultLocale([TITLE], { title: { en: "Home", de: empty } }, PAIR).overwrites).toEqual([])
    }
  })

  it("leaves a field alone when the default language has nothing, or both already match", () => {
    expect(copyDefaultLocale([TITLE], { title: { en: "", de: "x" } }, PAIR).changed).toBe(0)
    expect(copyDefaultLocale([TITLE], { title: { en: "Home", de: "Home" } }, PAIR).changed).toBe(0)
  })

  it("skips read-only and hidden fields", () => {
    const fields = [{ ...TITLE, readOnly: true }, { ...BODY, hidden: true }]
    expect(copyDefaultLocale(fields, { title: { en: "a" }, body: { en: "b" } }, PAIR).changed).toBe(0)
  })

  it("copies a value that shares nothing with the source", () => {
    const blocks = [{ type: "hero", data: {} }]
    const copy = copyDefaultLocale([testField({ name: "body", localized: true, widget: "blocks" })], { body: { en: blocks } }, PAIR)
    const next = copy.data["body"]
    if (!isRecord(next)) throw new Error("the copy did not write a localised value")
    expect(next["de"]).toEqual(blocks)
    expect(next["de"]).not.toBe(blocks)
  })

  it("does not touch the values it was given", () => {
    const values = { title: { en: "Home" } }
    copyDefaultLocale([TITLE], values, PAIR)
    expect(values).toEqual({ title: { en: "Home" } })
  })
})

const docOf = (...children: unknown[]): unknown => ({ root: { type: "root", version: 1, children } })
const EMPTY_PARAGRAPH = { type: "paragraph", version: 1, children: [] }
const TEXT_DOC = docOf({ type: "paragraph", version: 1, children: [{ type: "text", version: 1, text: "Hello" }] })

describe("what counts as empty", () => {
  it("reads a document with only an image, an embed, a divider or a block as having content", () => {
    for (const node of [
      { type: "image", version: 1, src: "/a.png" },
      { type: "embed", version: 1, provider: "youtube", url: "https://youtu.be/x" },
      { type: "horizontalrule", version: 1 },
      { type: "supatype-block", version: 1, block: { type: "hero", data: {} } },
    ]) expect(isEmptyLocalizedValue(docOf(node)), node.type).toBe(false)
  })

  it("reads no document, or one of empty paragraphs, as empty", () => {
    expect(isEmptyLocalizedValue(docOf(EMPTY_PARAGRAPH))).toBe(true)
    expect(isEmptyLocalizedValue(docOf())).toBe(true)
    expect(isEmptyLocalizedValue({})).toBe(true)
    expect(isEmptyLocalizedValue(null)).toBe(true)
  })

  it("asks before a copy replaces an image-only document, as it does any other content", () => {
    const imageOnly = docOf({ type: "image", version: 1, src: "/a.png" })
    const copy = copyDefaultLocale([BODY], { body: { en: TEXT_DOC, de: imageOnly } }, PAIR)
    expect(copy.overwrites).toEqual(["Body"])
    expect(copyDefaultLocale([BODY], { body: { en: imageOnly, de: docOf(EMPTY_PARAGRAPH) } }, PAIR).changed).toBe(1)
  })
})

describe("canCopyDefault", () => {
  it("offers the copy only with several languages and a non-default one being edited", () => {
    expect(canCopyDefault([1, 2], PAIR)).toBe(true)
    expect(canCopyDefault([1, 2], { current: "en", default: "en" })).toBe(false)
    expect(canCopyDefault([1], PAIR)).toBe(false)
  })

  it("counts zero and false as values", () => {
    expect(isEmptyLocalizedValue(0)).toBe(false)
    expect(isEmptyLocalizedValue(false)).toBe(false)
  })

  it("lists the fields a copy changed", () => {
    expect(changedFieldNames({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual(["b"])
  })
})
