import { describe, expect, it } from "vitest"
import { SUPATYPE_BLOCK_NODE_TYPE, isSupatypeBlockNode, richTextHasContent } from "../src/lexical.js"

const node = (block: unknown) => ({ type: SUPATYPE_BLOCK_NODE_TYPE, version: 1, block })

describe("isSupatypeBlockNode", () => {
  it("accepts a block node with a named entry and an object of fields", () => {
    expect(isSupatypeBlockNode(node({ type: "hero", data: { heading: "Hi" } }))).toBe(true)
    expect(isSupatypeBlockNode(node({ type: "hero", data: {} }))).toBe(true)
  })

  it("refuses another node type, an unnamed entry, or fields that are not an object", () => {
    expect(isSupatypeBlockNode({ type: "block", version: 1, block: { type: "hero", data: {} } })).toBe(false)
    expect(isSupatypeBlockNode(node({ type: "", data: {} }))).toBe(false)
    expect(isSupatypeBlockNode(node({ type: 3, data: {} }))).toBe(false)
    expect(isSupatypeBlockNode(node({ type: "hero", data: [] }))).toBe(false)
    expect(isSupatypeBlockNode(node({ type: "hero" }))).toBe(false)
    expect(isSupatypeBlockNode(node(null))).toBe(false)
  })
})

describe("a block in a document", () => {
  it("counts as content on its own", () => {
    const doc = { root: { type: "root", version: 1, children: [node({ type: "hero", data: {} })] } }
    expect(richTextHasContent(doc)).toBe(true)
  })
})
