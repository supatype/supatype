import { describe, expect, it } from "vitest"
import { canCopyDefault, changedFieldNames, copyDefaultLocale, isEmptyValue } from "../src/lib/copy-default-locale.js"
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
    const next = copy.data["body"] as { en: unknown[]; de: unknown[] }
    expect(next.de).toEqual(blocks)
    expect(next.de).not.toBe(blocks)
  })

  it("does not touch the values it was given", () => {
    const values = { title: { en: "Home" } }
    copyDefaultLocale([TITLE], values, PAIR)
    expect(values).toEqual({ title: { en: "Home" } })
  })
})

describe("canCopyDefault and isEmptyValue", () => {
  it("offers the copy only with several languages and a non-default one being edited", () => {
    expect(canCopyDefault([1, 2], PAIR)).toBe(true)
    expect(canCopyDefault([1, 2], { current: "en", default: "en" })).toBe(false)
    expect(canCopyDefault([1], PAIR)).toBe(false)
  })

  it("counts zero and false as values", () => {
    expect(isEmptyValue(0)).toBe(false)
    expect(isEmptyValue(false)).toBe(false)
  })

  it("lists the fields a copy changed", () => {
    expect(changedFieldNames({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual(["b"])
  })
})
