/**
 * The native RichText prints the same element tree as the web renderers (richTextTree from
 * @supatype/common), so these tests check the mapping to View, Text and Image and that the safety
 * decisions the walker makes survive it. `react-native` is replaced by components that print their
 * own name, so a rendered tree can be searched by kind.
 */

import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { create, type ReactTestRendererJSON } from "react-test-renderer"
import type { RichTextContent, RichTextNode } from "@supatype/common/richtext"
import { LOCALIZED_CASES, RENDER_CASES } from "../../common/tests/richtext-cases.js"

import { Linking, Text } from "react-native"
import { RichText, defaultRichTextStyles, type RichTextBlockProps } from "../src/rich-text.js"

const openURL = vi.mocked(Linking.openURL)


type Json = ReactTestRendererJSON
type Child = Json | string

function toJson(node: Json | Json[] | null): Json {
  if (node === null || Array.isArray(node)) throw new Error("expected one root node")
  return node
}

function draw(props: React.ComponentProps<typeof RichText>): Json {
  return toJson(create(<RichText {...props} />).toJSON())
}

function find(node: Child, predicate: (n: Json) => boolean): Json[] {
  if (typeof node === "string") return []
  const below = (node.children ?? []).flatMap((child) => find(child, predicate))
  return predicate(node) ? [node, ...below] : below
}

const ofType = (node: Child, type: string): Json[] => find(node, (n) => n.type === type)

function textOf(node: Child): string {
  if (typeof node === "string") return node
  return (node.children ?? []).map(textOf).join("")
}

/** A prop of a rendered node, as the unknown it is rather than the any the renderer types it as. */
function prop(node: Json | undefined, name: string): unknown {
  const value: unknown = node?.props[name]
  return value
}

/** A node the test has already searched for, failing the test when it is not there. */
function must(node: Json | undefined): Json {
  if (node === undefined) throw new Error("expected a node")
  return node
}

function flat(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((all, one) => ({ ...all, ...flat(one) }), {})
  return typeof style === "object" && style !== null ? { ...style } : {}
}

function textsWith(root: Json, words: string): Json[] {
  return find(root, (n) => n.type === "Text" && textOf(n) === words)
}

/** The innermost Text holding exactly these words: a format or link nested in a paragraph of the same words. */
function deepest(root: Json, words: string): Json | undefined {
  return textsWith(root, words).at(-1)
}

/** Every style the words sit under, outer to inner, merged the way React Native inherits text style. */
function inherited(root: Json, words: string): Record<string, unknown> {
  return textsWith(root, words).reduce<Record<string, unknown>>((all, n) => ({ ...all, ...flat(prop(n, "style")) }), {})
}

function isHandler(value: unknown): value is () => void {
  return typeof value === "function"
}

function press(node: Json): void {
  const handler = prop(node, "onPress")
  if (!isHandler(handler)) throw new Error("node has no onPress")
  handler()
}

function renderCase(name: string): Json {
  const found = RENDER_CASES.find((c) => c.name === name)
  if (found === undefined) throw new Error(`no case ${name}`)
  return draw({ content: found.content })
}

function localized(name: string, locale: string, fallbackLocale?: string): Json {
  const found = LOCALIZED_CASES.find((c) => c.name === name)
  if (found === undefined) throw new Error(`no case ${name}`)
  return draw({ content: found.content, locale, ...(fallbackLocale !== undefined && { fallbackLocale }) })
}

function paragraph(children: RichTextNode[]): RichTextNode {
  return { type: "paragraph", version: 1, children }
}

function words(text: string, format = 0): RichTextNode {
  return { type: "text", version: 1, text, format }
}

function documentOf(...nodes: RichTextNode[]): RichTextNode {
  return { type: "root", version: 1, children: nodes }
}

beforeEach(() => {
  openURL.mockReset()
  openURL.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("text blocks", () => {
  it("draws a paragraph as one Text holding its words", () => {
    const root = draw({ content: documentOf(paragraph([words("Hello "), words("world", 1)])) })
    const texts = ofType(root, "Text")
    expect(texts[0] && textOf(texts[0])).toBe("Hello world")
    expect(flat(prop(texts[0], "style"))).toEqual(flat(defaultRichTextStyles.paragraph))
  })

  it("nests inline formats as nested Text with their own style", () => {
    const root = renderCase("every single format bit")
    const styled = (words: string) => flat(prop(deepest(root, words), "style"))
    expect(styled("bold")).toMatchObject({ fontWeight: "bold" })
    expect(styled("italic")).toMatchObject({ fontStyle: "italic" })
    expect(styled("strikethrough")).toMatchObject({ textDecorationLine: "line-through" })
    expect(styled("underline")).toMatchObject({ textDecorationLine: "underline" })
    expect(styled("code")).toMatchObject(flat(defaultRichTextStyles.inlineCode))
    expect(styled("highlight")).toMatchObject(flat(defaultRichTextStyles.highlight))
    expect(styled("uppercase")).toMatchObject({ textTransform: "uppercase" })
    expect(styled("subscript")).toMatchObject(flat(defaultRichTextStyles.subscript))
    expect(styled("superscript")).toMatchObject(flat(defaultRichTextStyles.superscript))
  })

  it("keeps every combined format on the same words", () => {
    const root = renderCase("format bits combined")
    expect(inherited(root, "bold italic")).toMatchObject({ fontWeight: "bold", fontStyle: "italic" })
  })

  it("draws headings one to six with their own style", () => {
    const root = renderCase("headings h1 to h6")
    const keys = ["heading1", "heading2", "heading3", "heading4", "heading5", "heading6"] as const
    keys.forEach((key, i) => {
      const heading = deepest(root, `Heading h${i + 1}`)
      expect(flat(prop(heading, "style"))).toMatchObject(flat(defaultRichTextStyles[key]))
    })
  })

  it("applies alignment and indent from the document", () => {
    const root = renderCase("alignment and indent")
    expect(flat(prop(deepest(root, "center"), "style"))).toMatchObject({ textAlign: "center" })
    expect(flat(prop(deepest(root, "start"), "style"))).toMatchObject({ textAlign: "left" })
    expect(flat(prop(deepest(root, "end"), "style"))).toMatchObject({ textAlign: "right" })
    expect(Number(flat(prop(deepest(root, "indented twice"), "style"))["paddingLeft"])).toBeGreaterThan(0)
  })

  it("draws a quote in a View and keeps its inline format", () => {
    const root = renderCase("quote")
    const quote = ofType(root, "View").find((v) => flat(prop(v, "style"))["borderLeftWidth"] !== undefined)
    expect(flat(prop(quote, "style"))).toMatchObject(flat(defaultRichTextStyles.quote))
    expect(flat(prop(deepest(root, "words"), "style"))).toMatchObject({ fontStyle: "italic" })
  })

  it("turns a line break into a newline inside the Text", () => {
    expect(textOf(renderCase("line breaks and tabs"))).toBe("line one\nline two\tafter tab")
  })

  it("lets a caller override one kind of element and merges it over the default", () => {
    const content = documentOf(paragraph([words("styled")]))
    const root = draw({ content, styles: { paragraph: { color: "red" } }, style: { margin: 3 } })
    expect(flat(prop(root, "style"))).toMatchObject({ margin: 3 })
    const style = flat(prop(deepest(root, "styled"), "style"))
    expect(style).toMatchObject({ ...flat(defaultRichTextStyles.paragraph), color: "red" })
  })
})

describe("lists", () => {
  it("prefixes a bullet, a number from start, and a check mark", () => {
    const root = renderCase("bullet, numbered and check lists")
    const prefixes = ofType(root, "Text").map(textOf)
    expect(prefixes).toContain("\u2022")
    expect(prefixes).toContain("3.")
    expect(prefixes).toContain("4.")
    expect(prefixes).toContain("\u2611")
    expect(prefixes).toContain("\u2610")
  })

  it("gives a nested list no marker of its own and keeps the outer numbering", () => {
    const root = renderCase("nested list keeps the outer numbering")
    const markers = ofType(root, "Text").map(textOf).filter((t) => /^(\d+\.|\u2022)$/.test(t))
    expect(markers).toEqual(["1.", "\u2022", "\u2022", "2."])
  })
})

describe("links", () => {
  it("opens a safe href through Linking and drops unsafe ones to plain text", () => {
    const root = renderCase("script in text and unsafe link targets")
    const links = find(root, (n) => typeof prop(n, "onPress") === "function")
    expect(links).toHaveLength(1)
    press(must(links[0]))
    expect(openURL).toHaveBeenCalledTimes(1)
    expect(openURL.mock.calls[0]?.[0]).toContain("https://example.com/")
    expect(textOf(root)).toContain("js mixed case")
  })

  it("marks a link as a link and styles it", () => {
    const root = renderCase("links and autolinks")
    const link = deepest(root, "plain")
    expect(prop(link, "accessibilityRole")).toBe("link")
    expect(flat(prop(link, "style"))).toMatchObject(flat(defaultRichTextStyles.link))
    press(must(link))
    expect(openURL).toHaveBeenCalledWith("https://example.com/a?b=1&c=2")
  })

  it("does not throw when the device cannot open the link", async () => {
    openURL.mockRejectedValue(new Error("no handler"))
    const root = renderCase("links and autolinks")
    expect(() => press(must(deepest(root, "mail")))).not.toThrow()
    await Promise.resolve()
    expect(openURL).toHaveBeenCalledWith("mailto:someone@example.com")
  })
})

describe("blocks", () => {
  it("draws a divider as an empty View", () => {
    const root = renderCase("horizontal rule")
    const divider = ofType(root, "View").find((v) => (v.children ?? []).length === 0)
    expect(flat(prop(divider, "style"))).toMatchObject(flat(defaultRichTextStyles.divider))
  })

  it("draws a code block as monospace text with its newlines and tab", () => {
    const root = renderCase("code blocks")
    const block = ofType(root, "View").find((v) => flat(prop(v, "style"))["backgroundColor"] === flat(defaultRichTextStyles.codeBlock)["backgroundColor"])
    expect(block && textOf(block)).toBe('const a = "<b>&"\n\treturn a')
    expect(flat(prop(block, "style"))).toMatchObject(flat(defaultRichTextStyles.codeBlock))
  })

  it("draws a table as rows of cells with bold header cells", () => {
    const root = localized("table in en", "en")
    const rows = ofType(root, "View").filter((v) => flat(prop(v, "style"))["flexDirection"] === "row")
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => (row.children ?? []).map(textOf))).toEqual([
      ["Day", "Hours"],
      ["Monday", "9 to 5"],
      ["Saturday", "<closed>"],
    ])
    const head = deepest(root, "Day")
    expect(flat(prop(head, "style"))).toMatchObject(flat(defaultRichTextStyles.headerCellText))
    expect(flat(prop(deepest(root, "Monday"), "style"))["fontWeight"]).toBeUndefined()
  })

  it("draws an image with its alt text and the ratio the document saved", () => {
    const root = localized("image in en", "en")
    const [image] = ofType(root, "Image")
    expect(prop(image, "source")).toEqual({ uri: "https://project.example.com/storage/v1/object/public/images/shop/front-en.jpg" })
    expect(prop(image, "accessibilityLabel")).toBe("The shop front, with the door open")
    expect(flat(prop(image, "style"))["aspectRatio"]).toBeCloseTo(1200 / 800)
  })

  it("leaves out an image whose address is not safe, and one from a host not listed", () => {
    const unsafe = documentOf({ type: "image", version: 1, src: "javascript:alert(1)", altText: "x" })
    expect(ofType(draw({ content: unsafe }), "Image")).toHaveLength(0)
    const found = LOCALIZED_CASES.find((c) => c.name === "image in en")
    const listed = draw({ content: found?.content ?? null, locale: "en", imageHosts: ["images.unsplash.com"] })
    expect(ofType(listed, "Image")).toHaveLength(0)
  })

  it("asks resolveImage for a stored image's address", () => {
    const found = LOCALIZED_CASES.find((c) => c.name === "image in en")
    const resolveImage = vi.fn(() => "https://signed.example.com/a.jpg?sig=1")
    const root = draw({ content: found?.content ?? null, locale: "en", resolveImage })
    expect(prop(ofType(root, "Image")[0], "source")).toEqual({ uri: "https://signed.example.com/a.jpg?sig=1" })
  })
})

describe("embeds", () => {
  it("draws an embed as a tappable link that opens the video's own page, with no WebView", () => {
    const root = localized("embed in en", "en")
    const link = must(find(root, (n) => typeof prop(n, "onPress") === "function")[0])
    expect(textOf(link)).toBe("YouTube embed")
    press(link)
    expect(openURL).toHaveBeenCalledWith("https://www.youtube.com/watch?v=M7lc1UVf-VE")
    expect(flat(prop(link, "style"))).toMatchObject(flat(defaultRichTextStyles.embedLink))
  })

  it("draws a caption under the embed link with the figure caption style", () => {
    const embed = { type: "embed", version: 1, provider: "youtube", url: "https://www.youtube.com/watch?v=M7lc1UVf-VE", caption: "The tour" }
    const root = draw({ content: documentOf(embed) })
    const caption = deepest(root, "The tour")
    expect(flat(prop(caption, "style"))).toMatchObject(flat(defaultRichTextStyles.figureCaption))
    expect(textOf(root)).toBe("YouTube embedThe tour")
    const withoutCaption = draw({ content: documentOf({ ...embed, caption: "  " }) })
    expect(textOf(withoutCaption)).toBe("YouTube embed")
  })

  it("shows an embed from a provider that is not allowed as a plain link to its address", () => {
    const found = LOCALIZED_CASES.find((c) => c.name === "embed in en")
    const root = draw({ content: found?.content ?? null, locale: "en", embedProviders: ["vimeo"] })
    const link = must(find(root, (n) => typeof prop(n, "onPress") === "function")[0])
    expect(textOf(link)).toMatch(/^https:\/\/(www\.)?youtube\.com\/watch\?v=|^https:\/\/youtu\.be\//)
    press(link)
    expect(openURL).toHaveBeenCalledWith(textOf(link))
  })
})

describe("localized documents", () => {
  it("renders the locale asked for", () => {
    expect(textOf(localized("divider in en", "en"))).toBe("Above the lineBelow the line")
    expect(textOf(localized("divider in de", "de"))).toBe("Über der LinieUnter der Linie")
  })

  it("falls back to the fallback locale, and to nothing without one", () => {
    expect(textOf(localized("divider in fr falls back to en", "fr", "en"))).toBe("Above the lineBelow the line")
    expect(textOf(localized("divider in fr with no fallback", "fr"))).toBe("")
  })
})

describe("empty content", () => {
  it("renders nothing for null content", () => {
    expect(create(<RichText content={null} />).toJSON()).toBeNull()
  })
})

describe("package root", () => {
  it("does not import react-native, so a project that only signs in never needs it", async () => {
    vi.resetModules()
    let loaded = false
    vi.doMock("react-native", () => {
      loaded = true
      return {}
    })
    await import("../src/index.js")
    expect(loaded).toBe(false)
    await import("../src/rich-text.js")
    expect(loaded).toBe(true)
    vi.doUnmock("react-native")
  })
})

describe("RichText blocks", () => {
  const run = (words: string): RichTextNode => ({ type: "text", version: 1, text: words, format: 0, detail: 0, mode: "normal", style: "" })
  const paragraph = (words: string): RichTextNode => ({ type: "paragraph", version: 1, format: "", indent: 0, direction: null, children: [run(words)] })
  const block = (type: string, data: Record<string, unknown>): RichTextNode => ({ type: "supatype-block", version: 1, block: { type, data } })
  const doc = (...children: RichTextNode[]): RichTextContent => ({ root: { type: "root", version: 1, children } })

  function Hero({ block: entry, data }: RichTextBlockProps): React.ReactElement {
    return <Text accessibilityLabel={entry.type}>{String(data["heading"])}</Text>
  }

  it("draws a mapped block with its component, given the block and its data", () => {
    const tree = draw({ content: doc(block("hero", { heading: "Hi" })), blocks: { hero: Hero } })
    expect(textOf(must(find(tree, (n) => prop(n, "accessibilityLabel") === "hero")[0]))).toBe("Hi")
  })

  it("prints a labelled placeholder for a block type nothing is mapped to", () => {
    const tree = draw({ content: doc(block("hero", { heading: "Hi" })), blocks: { other: Hero } })
    const placeholder = must(find(tree, (n) => prop(n, "testID") === "supatype-block-hero")[0])
    expect(textOf(placeholder)).toBe("Block: hero")
    expect(prop(placeholder, "accessibilityLabel")).toBe("Block: hero")
  })

  it("hands the component the fields for the locale, falling back to the default", () => {
    const content = doc(block("hero", { heading: { en: "Hi", de: "" } }))
    const tree = draw({ content, blocks: { hero: Hero }, locale: "de", fallbackLocale: "en", locales: ["en", "de"] })
    expect(textOf(must(find(tree, (n) => prop(n, "accessibilityLabel") === "hero")[0]))).toBe("Hi")
  })

  it("keeps a block among paragraphs in document order", () => {
    const tree = draw({ content: doc(paragraph("before"), block("hero", { heading: "Hi" }), paragraph("after")), blocks: { hero: Hero } })
    expect((tree.children ?? []).map(textOf)).toEqual(["before", "Hi", "after"])
  })
})
