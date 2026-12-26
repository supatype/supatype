import React from "react"
import { describe, expect, it } from "vitest"
import { create } from "react-test-renderer"
import type { RichTextContent, RichTextNode } from "@supatype/common/richtext"
import { RichText, type RichTextBlockProps } from "../src/RichText.js"

const run = (words: string): RichTextNode => ({ type: "text", version: 1, text: words, format: 0, detail: 0, mode: "normal", style: "" })
const paragraph = (words: string): RichTextNode => ({ type: "paragraph", version: 1, format: "", indent: 0, direction: null, children: [run(words)] })
const block = (type: string, data: Record<string, unknown>): RichTextNode => ({ type: "supatype-block", version: 1, block: { type, data } })
const doc = (...children: RichTextNode[]): RichTextContent => ({ root: { type: "root", version: 1, children } })

function Hero({ block: entry, data }: RichTextBlockProps): React.ReactElement {
  return <section data-type={entry.type}>{String(data["heading"])}</section>
}

describe("RichText blocks", () => {
  it("draws a mapped block with its component, given the block and its data", () => {
    const root = create(<RichText content={doc(block("hero", { heading: "Hi" }))} blocks={{ hero: Hero }} />).root
    const section = root.findByType("section")
    expect(section.props["data-type"]).toBe("hero")
    expect(section.children).toEqual(["Hi"])
  })

  it("prints a labelled placeholder for a block type nothing is mapped to", () => {
    const root = create(<RichText content={doc(block("hero", { heading: "Hi" }))} blocks={{ other: Hero }} />).root
    const placeholder = root.findByProps({ "data-supatype-block-type": "hero" })
    expect(placeholder.children).toEqual(["Block: hero"])
  })

  it("prints the placeholder when no blocks prop is given, and never a prototype member", () => {
    const content = doc(block("constructor", { a: 1 }))
    const root = create(<RichText content={content} blocks={{}} />).root
    expect(root.findByProps({ "data-supatype-block-type": "constructor" }).children).toEqual(["Block: constructor"])
  })

  it("hands the component the fields for the locale, falling back to the default", () => {
    const content = doc(block("hero", { heading: { en: "Hi", de: "" } }))
    const root = create(<RichText content={content} blocks={{ hero: Hero }} locale="de" fallbackLocale="en" locales={["en", "de"]} />).root
    expect(root.findByType("section").children).toEqual(["Hi"])
  })

  it("keeps a block among paragraphs in document order", () => {
    const content = doc(paragraph("before"), block("hero", { heading: "Hi" }), paragraph("after"))
    const tree = create(<RichText content={content} blocks={{ hero: Hero }} />).toJSON()
    if (tree === null || Array.isArray(tree)) throw new Error("expected one root")
    expect((tree.children ?? []).map((c) => (typeof c === "string" ? c : c.type === "p" ? String(c.children?.[0]) : c.type))).toEqual(["before", "section", "after"])
  })
})
