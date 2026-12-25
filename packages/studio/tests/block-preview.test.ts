import { describe, expect, it } from "vitest"
import type { BlockTypeConfig } from "../src/config.js"
import { blockSummary } from "../src/lib/block-preview.js"
import { testField } from "./support.js"

const HERO: Pick<BlockTypeConfig, "fields" | "preview"> = {
  preview: { title: "heading", subtitle: "intro", media: "picture" },
  fields: [
    testField({ name: "heading", localized: true }),
    testField({ name: "intro", widget: "richtext" }),
    testField({ name: "picture", widget: "image", localized: true }),
  ],
}

const lexical = (text: string): unknown => ({ root: { children: [{ type: "paragraph", children: [{ type: "text", text }] }] } })

describe("blockSummary", () => {
  it("is empty for a type with no hint", () => {
    expect(blockSummary({ type: "x", data: { heading: { en: "A" } } }, { fields: HERO.fields }, "en", "en")).toEqual({ fallback: false })
    expect(blockSummary({ type: "x", data: {} }, undefined, "en", "en")).toEqual({ fallback: false })
  })

  it("cuts rich text to its first 80 characters of plain text", () => {
    const long = "word ".repeat(40)
    const { subtitle } = blockSummary({ type: "hero", data: { intro: lexical(long) } }, HERO, "en", "en")
    expect(subtitle).toBe(`${long.trim().slice(0, 80)}...`)
    expect(blockSummary({ type: "hero", data: { intro: lexical("Short") } }, HERO, "en", "en").subtitle).toBe("Short")
  })

  it("reduces Markdown to its words", () => {
    const type = { preview: { title: "body" }, fields: [testField({ name: "body", widget: "textarea" })] }
    const { title } = blockSummary({ type: "x", data: { body: "# Hello **big** [world](https://x.y)" } }, type, "en", "en")
    expect(title).toBe("Hello big world")
  })

  it("marks a default-locale value as a fallback, and an own value as none", () => {
    const own = blockSummary({ type: "hero", data: { heading: { en: "Launch", de: "Start" } } }, HERO, "de", "en")
    expect(own).toEqual({ title: "Start", fallback: false })
    const inherited = blockSummary({ type: "hero", data: { heading: { en: "Launch", de: "" } } }, HERO, "de", "en")
    expect(inherited).toEqual({ title: "Launch", fallback: true })
  })

  it("reads the media as a storage reference, in the locale with fallback", () => {
    const picture = { bucket: "images", path: "a.png" }
    const found = blockSummary({ type: "hero", data: { picture: { en: picture } } }, HERO, "de", "en")
    expect(found.media).toEqual(picture)
    expect(found.fallback).toBe(true)
  })

  it("ignores a hint naming a field the type does not have", () => {
    const type = { preview: { title: "gone" }, fields: HERO.fields }
    expect(blockSummary({ type: "hero", data: { gone: "x" } }, type, "en", "en")).toEqual({ fallback: false })
  })
})
