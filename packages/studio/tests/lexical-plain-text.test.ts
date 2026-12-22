import { describe, expect, it } from "vitest"
import { lexicalPlainText } from "../src/lib/localized-field.js"

const text = (value: string) => ({ type: "text", text: value })
const paragraph = (...children: unknown[]) => ({ type: "paragraph", children })

describe("lexicalPlainText", () => {
  it("puts a space between paragraphs so words do not run together", () => {
    const doc = { root: { type: "root", children: [paragraph(text("First line.")), paragraph(text("Second line."))] } }
    expect(lexicalPlainText(doc)).toBe("First line. Second line.")
  })

  it("keeps text runs inside one paragraph joined as written", () => {
    const doc = { root: { type: "root", children: [paragraph(text("Bold"), text("er"), { type: "link", children: [text(" link")] })] } }
    expect(lexicalPlainText(doc)).toBe("Bolder link")
  })

  it("reads a line break as a space and skips empty blocks", () => {
    const doc = { root: { type: "root", children: [paragraph(text("a"), { type: "linebreak" }, text("b")), paragraph(), paragraph(text("c"))] } }
    expect(lexicalPlainText(doc)).toBe("a b c")
  })
})
