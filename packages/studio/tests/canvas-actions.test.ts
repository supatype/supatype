import { describe, expect, it } from "vitest"
import {
  blockAddMessage,
  blockDeleteMessage,
  blockDeselectMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockPathOf,
  blockSelectMessage,
  readyMessage,
} from "@supatype/client/bindings"
import { insertedBlock, relocatedBlocks } from "../src/lib/block-ops.js"
import { blocksFieldsOf, effectOf, insertEffect, type CanvasContext } from "../src/lib/canvas-actions.js"
import { testField } from "./support.js"
import { np } from "./support-nested-blocks.js"

const hero = { type: "hero", data: { title: "Hello" } }
const prose = { type: "prose", data: { text: "Body" } }
const grid = { type: "grid", data: {} }

const SHARED = testField({ name: "body", widget: "blocks" })
const SEPARATE = testField({ name: "body", widget: "blocks", localized: true })

function ctx(over: Partial<CanvasContext> = {}): CanvasContext {
  return { fields: [SHARED], values: { body: [hero, prose, grid] }, locale: "en", canWrite: true, ...over }
}

describe("relocatedBlocks and insertedBlock", () => {
  it("moves a block to the index named, in both directions", () => {
    expect(relocatedBlocks([hero, prose, grid], 2, 0)).toEqual([grid, hero, prose])
    expect(relocatedBlocks([hero, prose, grid], 0, 2)).toEqual([prose, grid, hero])
  })

  it("refuses a move that names no block or goes nowhere", () => {
    expect(relocatedBlocks([hero, prose], 5, 0)).toBeNull()
    expect(relocatedBlocks([hero, prose], 0, 2)).toBeNull()
    expect(relocatedBlocks([hero, prose], 0, -1)).toBeNull()
    expect(relocatedBlocks([hero, prose], 1, 1)).toBeNull()
  })

  it("inserts so the new block sits at the index, clamped to the ends", () => {
    expect(insertedBlock([hero, prose], "grid", 1).map((b) => b.type)).toEqual(["hero", "grid", "prose"])
    expect(insertedBlock([hero, prose], "grid", 99).map((b) => b.type)).toEqual(["hero", "prose", "grid"])
    expect(insertedBlock([hero], "grid", -4).map((b) => b.type)).toEqual(["grid", "hero"])
  })
})

describe("effectOf, one shared array", () => {
  it("selects the block a page clicked", () => {
    expect(effectOf(blockSelectMessage("body", np(1)), ctx())).toEqual({ kind: "select", selection: { field: "body", path: np(1) } })
  })

  it("selects nothing when the page was clicked outside every block, for a reader too", () => {
    expect(effectOf(blockDeselectMessage(), ctx())).toEqual({ kind: "select", selection: null })
    expect(effectOf(blockDeselectMessage(), ctx({ canWrite: false }))).toEqual({ kind: "select", selection: null })
  })

  it("moves, selecting the block where it landed", () => {
    expect(effectOf(blockMoveMessage("body", np(2), np(0)), ctx())).toEqual({ kind: "change", field: "body", value: [grid, hero, prose], select: np(0) })
  })

  it("duplicates after the block and selects the copy", () => {
    expect(effectOf(blockDuplicateMessage("body", np(0)), ctx())).toEqual({ kind: "change", field: "body", value: [hero, hero, prose, grid], select: np(1) })
  })

  it("deletes and selects nothing", () => {
    expect(effectOf(blockDeleteMessage("body", np(1)), ctx())).toEqual({ kind: "change", field: "body", value: [hero, grid], select: null })
  })

  it("asks for a type when a block is to be added", () => {
    expect(effectOf(blockAddMessage("body", np(1)), ctx())).toEqual({ kind: "add", field: "body", at: np(1) })
    expect(insertEffect(ctx(), { field: "body", at: np(1) }, "prose")).toEqual({
      kind: "change",
      field: "body",
      value: [hero, { type: "prose", data: {} }, prose, grid],
      select: np(1),
    })
  })

  it("answers nothing for a field the model has no blocks in, a missing block, a nested path or a non-block message", () => {
    expect(effectOf(blockSelectMessage("other", np(0)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("body", np(9)), ctx())).toBeNull()
    expect(effectOf(blockDeleteMessage("body", np(9)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("body", np(0, 1)), ctx())).toBeNull()
    expect(effectOf(readyMessage(), ctx())).toBeNull()
  })

  it("lets a reader select and refuses every write", () => {
    const reader = ctx({ canWrite: false })
    expect(effectOf(blockSelectMessage("body", np(1)), reader)).not.toBeNull()
    expect(effectOf(blockMoveMessage("body", np(2), np(0)), reader)).toBeNull()
    expect(effectOf(blockDuplicateMessage("body", np(0)), reader)).toBeNull()
    expect(effectOf(blockDeleteMessage("body", np(0)), reader)).toBeNull()
    expect(effectOf(blockAddMessage("body", np(0)), reader)).toBeNull()
  })
})

describe("effectOf, a separate array per language", () => {
  const values = { body: { en: [hero, prose], de: [grid] } }

  it("works on the current language's array and leaves the others as they are", () => {
    const effect = effectOf(blockDuplicateMessage("body", np(0)), ctx({ fields: [SEPARATE], values, locale: "de" }))
    expect(effect).toEqual({ kind: "change", field: "body", value: { en: [hero, prose], de: [grid, grid] }, select: np(1) })
  })

  it("finds no block in a language whose array is empty", () => {
    const empty = ctx({ fields: [SEPARATE], values: { body: { en: [hero] } }, locale: "de" })
    expect(effectOf(blockSelectMessage("body", np(0)), empty)).toBeNull()
    expect(insertEffect(empty, { field: "body", at: np(0) }, "hero")).toEqual({
      kind: "change",
      field: "body",
      value: { en: [hero], de: [{ type: "hero", data: {} }] },
      select: np(0),
    })
  })
})

describe("blocksFieldsOf", () => {
  it("keeps the visible blocks fields only", () => {
    const text = testField({ name: "title" })
    const hidden = testField({ name: "extra", widget: "blocks", hidden: true })
    expect(blocksFieldsOf([text, SHARED, hidden])).toEqual([SHARED])
  })
})
