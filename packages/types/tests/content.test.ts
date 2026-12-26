import { describe, expect, it } from "vitest"
import { richTextHasContent } from "../src/lexical.js"

const text = (value: string) => ({ type: "text", version: 1, text: value })
const para = (...children: object[]) => ({ type: "paragraph", version: 1, children })
const doc = (...children: object[]) => ({ root: { type: "root", version: 1, children } })

describe("richTextHasContent", () => {
  it("is true for visible text, an image, an embed or a divider", () => {
    expect(richTextHasContent(doc(para(text("Hi"))))).toBe(true)
    expect(richTextHasContent(doc(para(), { type: "image", version: 1, src: "/a.png" }))).toBe(true)
    expect(richTextHasContent(doc({ type: "embed", version: 1, url: "https://vimeo.com/1", provider: "vimeo" }))).toBe(true)
    expect(richTextHasContent(doc({ type: "horizontalrule", version: 1 }))).toBe(true)
    expect(richTextHasContent("Plain words")).toBe(true)
  })

  it("is false for empty paragraphs, whitespace, an empty string and nothing", () => {
    expect(richTextHasContent(doc(para()))).toBe(false)
    expect(richTextHasContent(doc(para(text("  \n"))))).toBe(false)
    expect(richTextHasContent("   ")).toBe(false)
    expect(richTextHasContent(null)).toBe(false)
    expect(richTextHasContent(undefined)).toBe(false)
  })

  it("reads a root node or a list of nodes as well as an editor state", () => {
    expect(richTextHasContent(doc(para(text("Hi"))).root)).toBe(true)
    expect(richTextHasContent([para(), para(text("Hi"))])).toBe(true)
  })
})
