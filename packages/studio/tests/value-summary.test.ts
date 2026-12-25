import { describe, expect, it } from "vitest"
import { diffBlocks, diffRichText, richTextView, summaryKind, blockLines } from "../src/lib/value-summary.js"
import { blockEntriesOf } from "../src/lib/block-ops.js"
import { testField } from "./support.js"

const LOCALE = { current: "en", default: "en" }
const TYPES = [
  { name: "hero", label: "Hero", preview: { title: "heading" }, fields: [testField({ name: "heading", label: "Heading" })] },
  { name: "prose", label: "Prose", fields: [testField({ name: "text", label: "Text" })] },
]
const hero = (heading: string) => ({ type: "hero", data: { heading } })
const prose = (text: string) => ({ type: "prose", data: { text } })

function doc(...children: unknown[]): unknown {
  return { root: { type: "root", version: 1, children } }
}
const para = (text: string) => ({ type: "paragraph", version: 1, children: [{ type: "text", version: 1, text }] })
const blockNode = (b: { type: string; data: Record<string, unknown> }) => ({ type: "supatype-block", version: 1, block: b })

describe("richTextView", () => {
  it("reads the words, and one line per block with its preview title", () => {
    const view = richTextView(doc(para("Hello"), blockNode(hero("Big")), para("World")), TYPES, LOCALE)
    expect(view?.text).toBe("Hello World")
    expect(view?.blocks).toEqual([{ type: "hero", label: "Hero", title: "Big" }])
  })

  it("is null for a value that is not a document", () => {
    expect(richTextView("plain", TYPES, LOCALE)).toBeNull()
    expect(richTextView({ a: 1 }, TYPES, LOCALE)).toBeNull()
  })

  it("ignores a node of type supatype-block that holds no usable block", () => {
    const bad = { type: "supatype-block", version: 1, block: { type: "", data: {} } }
    expect(richTextView(doc(bad), TYPES, LOCALE)?.blocks).toEqual([])
  })
})

describe("blockLines and summaryKind", () => {
  it("names each block with its title, or its type when the type is unknown", () => {
    expect(blockLines([hero("A"), prose("b"), { type: "mystery", data: {} }], TYPES, LOCALE)).toEqual([
      { type: "hero", label: "Hero", title: "A" },
      { type: "prose", label: "Prose", title: null },
      { type: "mystery", label: "mystery", title: null },
    ])
  })

  it("tells a document, a block list and anything else apart", () => {
    expect(summaryKind(doc())).toBe("richtext")
    expect(summaryKind([hero("A")])).toBe("blocks")
    expect(summaryKind([1, 2])).toBeNull()
    expect(summaryKind({ a: 1 })).toBeNull()
    expect(summaryKind([hero("A")], testField({ name: "x", widget: "richtext" }))).toBeNull()
  })
})

describe("diffBlocks", () => {
  const statuses = (before: unknown[], after: unknown[]): string[] =>
    diffBlocks(blockEntriesOf(before), blockEntriesOf(after), TYPES, LOCALE).map((c) => c.status)

  it("marks an added block", () => {
    expect(statuses([hero("A")], [hero("A"), prose("x")])).toEqual(["same", "added"])
  })

  it("marks a removed block, after the blocks that remain", () => {
    expect(statuses([hero("A"), prose("x")], [hero("A")])).toEqual(["same", "removed"])
  })

  it("marks a block that only changed place as moved, with where it was and is", () => {
    const changes = diffBlocks([hero("A"), prose("x"), prose("y")], [prose("x"), prose("y"), hero("A")], TYPES, LOCALE)
    const moved = changes.filter((c) => c.status === "moved")
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({ from: 0, to: 2 })
  })

  it("shows the text change per block, labelled by the type's field", () => {
    const [change] = diffBlocks([hero("Old")], [hero("New")], TYPES, LOCALE)
    expect(change).toMatchObject({ status: "changed", fields: [{ field: "Heading", from: "Old", to: "New" }] })
  })

  it("is all same when nothing differs", () => {
    expect(statuses([hero("A"), prose("x")], [hero("A"), prose("x")])).toEqual(["same", "same"])
  })
})

describe("diffRichText", () => {
  it("reports the words that changed and the blocks added", () => {
    const change = diffRichText(doc(para("One")), doc(para("Two"), blockNode(hero("A"))), TYPES, LOCALE)
    expect(change?.text).toEqual({ from: "One", to: "Two" })
    expect(change?.blocks.map((b) => b.status)).toEqual(["added"])
  })

  it("reports no text change when the words match", () => {
    expect(diffRichText(doc(para("One")), doc(para("One")), TYPES, LOCALE)?.text).toBeNull()
  })

  it("treats a missing side as an empty document, and refuses a value that is not one", () => {
    expect(diffRichText(null, doc(para("New")), TYPES, LOCALE)?.text).toEqual({ from: "", to: "New" })
    expect(diffRichText("text", doc(), TYPES, LOCALE)).toBeNull()
  })
})
