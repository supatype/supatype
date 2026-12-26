import { describe, expect, it } from "vitest"
import { SUPATYPE_BLOCK_NODE_TYPE, isRecord, isSupatypeBlockNode, richTextHasContent, toBlockEntry } from "../src/lexical.js"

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

describe("toBlockEntry", () => {
  it("keeps a well formed entry with every key it carries", () => {
    expect(toBlockEntry({ type: "hero", data: { a: 1 }, extra: true })).toEqual({ type: "hero", data: { a: 1 }, extra: true })
  })

  it("reads a malformed entry with what it has, and refuses what is no object", () => {
    expect(toBlockEntry({ type: 3, data: [] })).toEqual({ type: "", data: {} })
    expect(toBlockEntry({})).toEqual({ type: "", data: {} })
    for (const raw of [null, undefined, "hero", 4, ["hero"]]) expect(toBlockEntry(raw)).toBeNull()
  })
})

describe("isRecord", () => {
  it("accepts a plain object only", () => {
    expect(isRecord({})).toBe(true)
    for (const value of [null, undefined, [], "x", 1]) expect(isRecord(value)).toBe(false)
  })
})
