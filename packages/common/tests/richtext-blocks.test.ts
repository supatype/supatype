import { describe, expect, it } from "vitest"
import type { SerializedLexicalNode } from "@supatype/types/lexical"
import { componentFor, isBlockChild, renderRichText, resolveBlockData, richTextTree, type RichTextOptions } from "../src/richtext.js"

const LOCALES = ["en", "de"]
const LOCALISED: RichTextOptions = { locale: "de", fallbackLocale: "en", locales: LOCALES }

function paragraph(words: string): SerializedLexicalNode {
  const run = { type: "text", version: 1, text: words, format: 0, detail: 0, mode: "normal", style: "" }
  return { type: "paragraph", version: 1, format: "", indent: 0, direction: null, children: [run] }
}

function block(type: string, data: Record<string, unknown>): SerializedLexicalNode {
  return { type: "supatype-block", version: 1, block: { type, data } }
}

const doc = (...children: SerializedLexicalNode[]) => ({ root: { type: "root", version: 1, children } })

describe("richTextTree turns a block node into a block child", () => {
  it("carries the block type and its data", () => {
    const tree = richTextTree(doc(block("hero", { heading: "Hi" })))
    expect(tree).toEqual([{ block: { type: "hero", data: { heading: "Hi" } }, data: { heading: "Hi" }, node: 0 }])
  })

  it("marks a block with its index among the root's children, not among the walked output", () => {
    const tree = richTextTree(doc(paragraph("a"), paragraph("b"), block("hero", {}), paragraph("c"), block("quote", {})))
    expect(tree.filter(isBlockChild).map((c) => [c.block.type, c.node])).toEqual([["hero", 2], ["quote", 4]])
  })

  it("counts a malformed root child, which prints nothing, in the index", () => {
    const tree = richTextTree(doc({ type: "supatype-block", version: 1 }, block("hero", {})))
    expect(tree.filter(isBlockChild).map((c) => c.node)).toEqual([1])
  })

  it("leaves the HTML output unchanged by the marker", () => {
    expect(renderRichText(doc(paragraph("a"), block("hero", { x: 1 })))).toBe('<p>a</p><div data-supatype-block-type="hero">Block: hero</div>')
  })

  it("keeps a block among paragraphs in document order", () => {
    const tree = richTextTree(doc(paragraph("before"), block("hero", {}), paragraph("after")))
    expect(tree.map((c) => (typeof c === "string" ? c : isBlockChild(c) ? `block:${c.block.type}` : String(c.children[0])))).toEqual(["before", "block:hero", "after"])
  })

  it("renders a node that only looks like a block as an unknown node, not a block", () => {
    const tree = richTextTree(doc({ type: "supatype-block", version: 1, block: { type: "", data: {} } }))
    expect(tree).toEqual([])
  })
})

describe("renderRichText prints a block as a placeholder", () => {
  it("labels it and carries the block type", () => {
    expect(renderRichText(doc(block("hero", { heading: "Hi" })))).toBe('<div data-supatype-block-type="hero">Block: hero</div>')
  })

  it("escapes the block type", () => {
    const html = renderRichText(doc(block('x"><script>', { a: 1 })))
    expect(html).not.toContain("<script>")
    expect(html).toBe('<div data-supatype-block-type="x&quot;&gt;&lt;script&gt;">Block: x&quot;&gt;&lt;script&gt;</div>')
  })

  it("hides a placeholder with no data from screen readers", () => {
    expect(renderRichText(doc(block("divider", {})))).toBe('<div data-supatype-block-type="divider" aria-hidden="true">Block: divider</div>')
  })

  it("keeps a block among paragraphs in document order", () => {
    const html = renderRichText(doc(paragraph("before"), block("hero", { a: 1 }), paragraph("after")))
    expect(html).toBe('<p>before</p><div data-supatype-block-type="hero">Block: hero</div><p>after</p>')
  })
})

describe("localised values inside block data", () => {
  it("reads the locale's own value", () => {
    const tree = richTextTree(doc(block("hero", { heading: { en: "Hi", de: "Hallo" } })), LOCALISED)
    expect(tree[0]).toMatchObject({ data: { heading: "Hallo" }, block: { data: { heading: { en: "Hi", de: "Hallo" } } } })
  })

  it("falls back to the fallback locale when the locale has nothing", () => {
    const empty = resolveBlockData({ heading: { en: "Hi", de: "" }, sub: { en: "Sub" } }, LOCALISED)
    expect(empty).toEqual({ heading: "Hi", sub: "Sub" })
  })

  it("resolves inside arrays and blocks nested in a block", () => {
    const data = { sections: [{ type: "cell", data: { title: { en: "A", de: "B" } } }] }
    expect(resolveBlockData(data, LOCALISED)).toEqual({ sections: [{ type: "cell", data: { title: "B" } }] })
  })

  it("leaves an object that is not a locale map alone", () => {
    const data = { link: { url: "/a", en: "x" }, empty: {}, meta: { de: "d", fr: "f" } }
    expect(resolveBlockData(data, LOCALISED)).toEqual(data)
  })

  it("resolves nothing without the project's locales, rather than guessing", () => {
    const data = { heading: { en: "Hi", de: "Hallo" } }
    expect(resolveBlockData(data, { locale: "de", fallbackLocale: "en" })).toBe(data)
  })

  it("resolves nothing without a locale", () => {
    const data = { heading: { en: "Hi", de: "Hallo" } }
    expect(resolveBlockData(data, { locales: LOCALES })).toBe(data)
  })
})

describe("componentFor", () => {
  const blocks = { hero: "Hero" }

  it("finds the component the map holds for a type", () => {
    expect(componentFor(blocks, "hero")).toBe("Hero")
  })

  it("finds nothing for an unmapped type, no map, or a name inherited from Object", () => {
    expect(componentFor(blocks, "quote")).toBeUndefined()
    expect(componentFor(undefined, "hero")).toBeUndefined()
    expect(componentFor(blocks, "constructor")).toBeUndefined()
    expect(componentFor(blocks, "toString")).toBeUndefined()
  })
})
