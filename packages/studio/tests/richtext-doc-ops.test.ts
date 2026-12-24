import { describe, expect, it } from "vitest"
import {
  MAX_DOCUMENT_BYTES,
  blockNodeAt,
  isStorableDocument,
  nodeCount,
  withBlockNodeAt,
  withBlockNodesInserted,
} from "../src/lib/richtext-doc-ops.js"
import { rootChildrenOf } from "./support.js"

const paragraph = { type: "paragraph", version: 1, children: [] }
const callout = { type: "supatype-block", version: 1, block: { type: "callout", data: { text: "Hi" } } }
const doc = { root: { type: "root", version: 1, direction: "ltr", children: [paragraph, callout, paragraph] }, extra: 1 }

describe("blockNodeAt", () => {
  it("reads the block a root child holds", () => {
    expect(blockNodeAt(doc, 1)).toEqual({ type: "callout", data: { text: "Hi" } })
  })

  it("is null for a child that is not a block, a missing child, or no document", () => {
    expect(blockNodeAt(doc, 0)).toBeNull()
    expect(blockNodeAt(doc, 9)).toBeNull()
    expect(blockNodeAt(null, 0)).toBeNull()
    expect(blockNodeAt({ root: "x" }, 0)).toBeNull()
  })
})

describe("withBlockNodeAt", () => {
  it("replaces the block and keeps every other node and key", () => {
    const next = withBlockNodeAt(doc, 1, { type: "callout", data: { text: "Bye" } })
    expect(next).toEqual({ ...doc, root: { ...doc.root, children: [paragraph, { ...callout, block: { type: "callout", data: { text: "Bye" } } }, paragraph] } })
    expect(doc.root.children[1]).toBe(callout)
  })

  it("refuses a child that is not a block node", () => {
    expect(withBlockNodeAt(doc, 0, { type: "callout", data: {} })).toBeNull()
    expect(withBlockNodeAt(doc, 7, { type: "callout", data: {} })).toBeNull()
  })
})

describe("withBlockNodesInserted", () => {
  const entry = { type: "callout", data: {} }

  it("inserts block nodes at the index, clamped to the ends", () => {
    const kinds = (d: unknown): unknown[] => rootChildrenOf(d).map((c) => (typeof c === "object" && c !== null && "type" in c ? c.type : null))
    expect(kinds(withBlockNodesInserted(doc, [entry, entry], 1))).toEqual(["paragraph", "supatype-block", "supatype-block", "supatype-block", "paragraph"])
    expect(kinds(withBlockNodesInserted(doc, [entry], 99)).slice(-1)).toEqual(["supatype-block"])
    expect(kinds(withBlockNodesInserted(doc, [entry], -3))[0]).toBe("supatype-block")
  })

  it("starts a document when there is none", () => {
    expect(withBlockNodesInserted(null, [entry], 0)).toMatchObject({ root: { type: "root", children: [{ type: "supatype-block", version: 1, block: entry }] } })
    expect(nodeCount(withBlockNodesInserted(undefined, [entry], 4))).toBe(1)
  })
})

describe("isStorableDocument", () => {
  it("takes a Lexical document and nothing else", () => {
    expect(isStorableDocument(doc)).toBe(true)
    for (const bad of [null, "x", [], {}, { root: null }, { root: { type: "paragraph" } }, { root: [] }]) expect(isStorableDocument(bad)).toBe(false)
  })

  it("refuses a document of a megabyte or more, and one that cannot be serialised", () => {
    const big = { root: { type: "root", children: [{ text: "x".repeat(MAX_DOCUMENT_BYTES) }] } }
    expect(isStorableDocument(big)).toBe(false)
    const cyclic: Record<string, unknown> = { root: { type: "root" } }
    cyclic["self"] = cyclic
    expect(isStorableDocument(cyclic)).toBe(false)
  })
})
