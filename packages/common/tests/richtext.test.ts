import { describe, expect, it } from "vitest"
import type { SerializedLexicalNode } from "@supatype/types/lexical"
import { pickLocale, renderRichText, safeHref } from "../src/richtext.js"
import { LOCALIZED_CASES, RENDER_CASES } from "./richtext-cases.js"

function paragraph(children: SerializedLexicalNode[]): SerializedLexicalNode {
  return { type: "paragraph", version: 1, format: "", indent: 0, direction: null, children }
}

function text(value: string): SerializedLexicalNode {
  return { type: "text", version: 1, text: value, format: 0, detail: 0, mode: "normal", style: "" }
}

describe("renderRichText renders what Lexical saves", () => {
  it.each(RENDER_CASES)("$name", ({ content, html }) => {
    expect(renderRichText(content)).toBe(html)
  })
})

describe("renderRichText renders a Localized<RichText> value in the locale asked for", () => {
  it.each(LOCALIZED_CASES)("$name", ({ content, locale, fallbackLocale, html }) => {
    expect(renderRichText(content, { locale, ...(fallbackLocale !== undefined && { fallbackLocale }) })).toBe(html)
  })
})

describe("renderRichText tables written by another client", () => {
  const cell = (words: string, extra: Record<string, unknown> = {}): SerializedLexicalNode =>
    ({ type: "tablecell", version: 1, headerState: 0, colSpan: 1, children: [paragraph([text(words)])], ...extra })
  const row = (cells: SerializedLexicalNode[]): SerializedLexicalNode => ({ type: "tablerow", version: 1, children: cells })
  const table = (rows: SerializedLexicalNode[]): SerializedLexicalNode => ({ type: "table", version: 1, children: rows })

  it("keeps a merged cell's span and prints a column header cell in the body as th", () => {
    const html = renderRichText(table([
      row([cell("Wide", { colSpan: 2 })]),
      row([cell("Side", { headerState: 2 }), cell("Tall", { rowSpan: 3 })]),
    ]))
    expect(html).toBe('<table><tbody><tr><td colspan="2"><p>Wide</p></td></tr><tr><th><p>Side</p></th><td rowspan="3"><p>Tall</p></td></tr></tbody></table>')
  })

  it("keeps a first row out of the head when only its first cell is a column header", () => {
    const html = renderRichText(table([
      row([cell("Name", { headerState: 2 }), cell("Ada")]),
      row([cell("Role", { headerState: 2 }), cell("Engineer")]),
    ]))
    expect(html).toBe("<table><tbody><tr><th><p>Name</p></th><td><p>Ada</p></td></tr><tr><th><p>Role</p></th><td><p>Engineer</p></td></tr></tbody></table>")
  })

  it("puts a first row in the head when its cells are row headers, the corner cell included", () => {
    const html = renderRichText(table([
      row([cell("", { headerState: 3 }), cell("Q1", { headerState: 1 })]),
      row([cell("Sales", { headerState: 2 }), cell("10")]),
    ]))
    expect(html).toBe("<table><thead><tr><th><p><br /></p></th><th><p>Q1</p></th></tr></thead><tbody><tr><th><p>Sales</p></th><td><p>10</p></td></tr></tbody></table>")
  })

  it("prints the words of a row found outside a table, and no table markup", () => {
    expect(renderRichText([row([cell("Stray")])])).toBe("<p>Stray</p>")
  })
})

describe("renderRichText images", () => {
  const image = (fields: Record<string, unknown>): SerializedLexicalNode => ({ type: "image", version: 1, ...fields })

  it("leaves out an image whose address is a data URL, a script or another scheme", () => {
    for (const src of ["data:image/png;base64,AAAA", "javascript:alert(1)", " JaVa\tScRiPt:alert(1)", "file:///etc/passwd", "", "//other.test/a.png", "/\\other.test/a.png"]) {
      expect(renderRichText([image({ src, altText: "x" })])).toBe("")
    }
  })

  it("keeps an image on a path of the page's own site, with empty alt text when it has none", () => {
    expect(renderRichText([image({ src: "/img/a.png" })])).toBe('<figure><img src="/img/a.png" alt="" loading="lazy" /></figure>')
  })

  it("loads the image from the address resolveImage gives for its storage object", () => {
    const html = renderRichText([image({ src: "https://x.test/public/a.png", altText: "A", bucket: "private", path: "a.png" })], {
      resolveImage: ({ bucket, path }) => (bucket === "private" ? `https://x.test/signed/${path}?token=t` : undefined),
    })
    expect(html).toBe('<figure><img src="https://x.test/signed/a.png?token=t" alt="A" loading="lazy" /></figure>')
  })

  it("refuses an unsafe address from resolveImage too", () => {
    const stored = image({ src: "https://x.test/a.png", bucket: "b", path: "a.png" })
    expect(renderRichText([stored], { resolveImage: () => "data:image/png;base64,AAAA" })).toBe("")
  })

  it("keeps an image linked from a listed host and leaves out one from any other", () => {
    const hosts = { imageHosts: ["images.unsplash.com"] }
    const linked = image({ src: "https://images.unsplash.com/photo-1.jpg", altText: "A", bucket: "", path: "" })
    expect(renderRichText([linked], hosts)).toBe('<figure><img src="https://images.unsplash.com/photo-1.jpg" alt="A" loading="lazy" /></figure>')
    expect(renderRichText([image({ src: "https://evil.test/photo-1.jpg", bucket: "", path: "" })], hosts)).toBe("")
  })

  it("holds a stored image's saved address to the list, unless resolveImage gives its address", () => {
    const stored = image({ src: "https://project.test/storage/a.png", bucket: "b", path: "a.png" })
    const hosts = ["images.unsplash.com"]
    expect(renderRichText([stored], { imageHosts: hosts })).toBe("")
    const resolved = renderRichText([stored], { imageHosts: hosts, resolveImage: ({ path }) => `https://project.test/signed/${path}` })
    expect(resolved).toBe('<figure><img src="https://project.test/signed/a.png" alt="" loading="lazy" /></figure>')
  })

  it("asks resolveImage only about an image from storage", () => {
    const asked: string[] = []
    const resolveImage = ({ src }: { src: string }): undefined => { asked.push(src); return undefined }
    renderRichText([image({ src: "https://images.unsplash.com/a.jpg", bucket: "", path: "" }), image({ src: "/b/a.png", bucket: "b", path: "a.png" })], { resolveImage })
    expect(asked).toEqual(["/b/a.png"])
  })
})

describe("renderRichText embeds", () => {
  const embed = (url: unknown, provider: unknown): SerializedLexicalNode => ({ type: "embed", version: 1, url, provider })
  const link = (url: string): string => `<p><a href="${url}" rel="noopener noreferrer">${url}</a></p>`

  it("frames the provider's own embed page, built from the link rather than printed as saved", () => {
    const html = renderRichText([embed("https://codesandbox.io/p/sandbox/abc-123?file=/x", "codesandbox")])
    expect(html).toContain('<iframe src="https://codesandbox.io/embed/abc-123" title="CodeSandbox embed"')
    expect(html).toContain('sandbox="allow-forms allow-modals allow-popups allow-presentation allow-same-origin allow-scripts"')
    expect(html).not.toContain("<script")
  })

  it("prints a plain link when the provider is left out of embedProviders", () => {
    const url = "https://www.youtube.com/watch?v=M7lc1UVf-VE"
    expect(renderRichText([embed(url, "youtube")], { embedProviders: ["vimeo"] })).toBe(link(url))
  })

  it("prints a plain link for a provider it does not know, or a link not on the provider's site", () => {
    expect(renderRichText([embed("https://example.com/talk", "slideshare")])).toBe(link("https://example.com/talk"))
    expect(renderRichText([embed("https://evil.example/watch?v=M7lc1UVf-VE", "youtube")])).toBe(link("https://evil.example/watch?v=M7lc1UVf-VE"))
  })

  it("prints nothing for a link that is not a web page", () => {
    for (const url of ["javascript:alert(1)", "/watch?v=M7lc1UVf-VE", "", 42]) {
      expect(renderRichText([embed(url, "youtube")])).toBe("")
    }
  })
})

describe("renderRichText embed captions", () => {
  const youtube = "https://www.youtube.com/watch?v=M7lc1UVf-VE"
  const captioned = (url: string, provider: string, caption: unknown): SerializedLexicalNode =>
    ({ type: "embed", version: 1, url, provider, caption })
  const plain = (url: string, provider: string): string => renderRichText([{ type: "embed", version: 1, url, provider }])

  it("puts the frame and its caption in a figure, the caption as text", () => {
    const html = renderRichText([captioned(youtube, "youtube", " Watch <this> & that ")])
    expect(html).toBe(`<figure class="su-embed-figure">${plain(youtube, "youtube")}<figcaption>Watch &lt;this&gt; &amp; that</figcaption></figure>`)
  })

  it("keeps the caption under the plain link an embed falls back to", () => {
    const url = "https://example.com/talk"
    expect(renderRichText([captioned(url, "slideshare", "The talk")])).toBe(`<figure class="su-embed-figure">${plain(url, "slideshare")}<figcaption>The talk</figcaption></figure>`)
  })

  it("prints an embed as before when its caption is blank or not text", () => {
    expect(plain(youtube, "youtube")).not.toContain("<figure")
    for (const caption of ["", "   ", 42, null, undefined]) {
      expect(renderRichText([captioned(youtube, "youtube", caption)])).toBe(plain(youtube, "youtube"))
    }
  })

  it("prints no caption on its own when the embed itself prints nothing", () => {
    expect(renderRichText([captioned("javascript:alert(1)", "youtube", "Click me")])).toBe("")
  })

  it("takes each locale's caption from that locale's document", () => {
    const doc = (caption: string) => ({ root: { type: "root", version: 1, children: [captioned(youtube, "youtube", caption)] } })
    const value = { en: doc("A talk"), de: doc("Ein Vortrag") }
    expect(renderRichText(value, { locale: "de" })).toContain("<figcaption>Ein Vortrag</figcaption>")
    expect(renderRichText(value, { locale: "fr", fallbackLocale: "en" })).toContain("<figcaption>A talk</figcaption>")
  })
})

describe("pickLocale", () => {
  const en = { root: { type: "root", version: 1, children: [] } }

  it("falls back when the locale's document is null, missing or an empty string", () => {
    expect(pickLocale({ en, de: null }, "de", "en")).toBe(en)
    expect(pickLocale({ en }, "de", "en")).toBe(en)
    expect(pickLocale({ en, de: "" }, "de", "en")).toBe(en)
  })

  it("falls back when the locale's document shows nothing, as one saved after its words were deleted", () => {
    const words = { root: { type: "root", version: 1, children: [{ type: "paragraph", version: 1, children: [{ type: "text", version: 1, text: "Hallo" }] }] } }
    const blank = { root: { type: "root", version: 1, children: [{ type: "paragraph", version: 1, children: [] }] } }
    expect(pickLocale({ en: words, fr: blank }, "fr", "en")).toBe(words)
    expect(pickLocale({ en: words, fr: blank }, "fr")).toBeNull()
  })

  it("leaves a document, a node and a list of nodes alone, whatever the locale", () => {
    expect(pickLocale(en, "de", "en")).toBe(en)
    expect(pickLocale(en.root, "de")).toBe(en.root)
    const nodes = [en.root]
    expect(pickLocale(nodes, "de")).toBe(nodes)
  })

  it("leaves a locale map alone when no locale is asked for", () => {
    const map = { en }
    expect(pickLocale(map, undefined)).toBe(map)
  })
})

describe("renderRichText input forms", () => {
  const body = paragraph([text("hi")])

  it("takes the editor state, the root node, or a list of nodes", () => {
    const root: SerializedLexicalNode = { type: "root", version: 1, children: [body] }
    expect(renderRichText({ root })).toBe("<p>hi</p>")
    expect(renderRichText(root)).toBe("<p>hi</p>")
    expect(renderRichText([body, body])).toBe("<p>hi</p><p>hi</p>")
  })

  it("renders nothing for null and undefined", () => {
    expect(renderRichText(null)).toBe("")
    expect(renderRichText(undefined)).toBe("")
  })

  it("renders nothing for a column value that is not a document at all", () => {
    for (const value of ["plain words", 42, true]) {
      expect(renderRichText(value)).toBe("")
    }
  })

  it("keeps an empty paragraph's height the way Lexical's export does", () => {
    expect(renderRichText([paragraph([])])).toBe("<p><br /></p>")
  })

  it("renders the words of a node type it does not know instead of dropping them", () => {
    const mention: SerializedLexicalNode = { type: "mention", version: 1, text: "@nic <b>" }
    const block: SerializedLexicalNode = { type: "custom-block", version: 1, children: [text("inside")] }
    expect(renderRichText([paragraph([mention]), block])).toBe("<p>@nic &lt;b&gt;</p>inside")
  })

  it("ignores fields of the wrong type rather than printing them", () => {
    const heading: SerializedLexicalNode = { type: "heading", version: 1, tag: "script", children: [text("t")] }
    const link: SerializedLexicalNode = { type: "link", version: 1, url: 42, target: "_blank", children: [text("l")] }
    expect(renderRichText([heading, paragraph([link])])).toBe("<p>t</p><p>l</p>")
  })
})

describe("safeHref", () => {
  it.each([
    ["\u0001javascript:alert(1)", undefined],
    ["JAVASCRIPT:alert(1)", undefined],
    ["java\nscript:alert(1)", undefined],
    ["file:///etc/passwd", undefined],
    ["   ", undefined],
    ["  https://example.com  ", "https://example.com"],
    ["//cdn.example.com/a", "//cdn.example.com/a"],
    ["#section", "#section"],
    ["?page=2", "?page=2"],
    ["tel:+441234", "tel:+441234"],
  ])("%j becomes %j", (url, expected) => {
    expect(safeHref(url)).toBe(expected)
  })
})
