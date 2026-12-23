import { describe, expect, it } from "vitest"
import {
  blockAddMessage,
  blockDeleteMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockPathOf,
  blockSelectMessage,
  type BlockPath,
} from "@supatype/client/bindings"
import { listBinding } from "../src/lib/block-tree.js"
import { addableTypes, effectOf, insertEffect, type CanvasContext, type CanvasEffect } from "../src/lib/canvas-actions.js"
import { testField } from "./support.js"

// One block type, `columns`, holds two blocks fields. Each takes different block types, so a path
// that lands in the wrong one is told apart by what it finds, not just by luck of the indexes.

const note = { name: "note", label: "Note", fields: [testField({ name: "text" })] }
const quote = { name: "quote", label: "Quote", fields: [testField({ name: "by" })] }
const columns = {
  name: "columns",
  label: "Columns",
  fields: [
    testField({ name: "left", widget: "blocks", options: { blockTypes: [note] } }),
    testField({ name: "right", widget: "blocks", options: { blockTypes: [quote] } }),
    testField({ name: "spare", widget: "blocks", hidden: true, options: { blockTypes: [note] } }),
  ],
}
const BODY = testField({ name: "body", widget: "blocks", options: { blockTypes: [columns] } })

const n = (text: string) => ({ type: "note", data: { text } })
const q = (by: string) => ({ type: "quote", data: { by } })

function value(): Array<{ type: string; data: Record<string, unknown> }> {
  return [{ type: "columns", data: { left: [n("l0"), n("l1")], right: [q("r0"), q("r1"), q("r2")] } }]
}

function ctx(): CanvasContext {
  return { fields: [BODY], values: { body: value() }, locale: "en", canWrite: true }
}

const left = (index: number): BlockPath => blockPathOf("body", 0, { field: "left", index })
const right = (index: number): BlockPath => blockPathOf("body", 0, { field: "right", index })

function lists(effect: CanvasEffect | null): { left: unknown[]; right: unknown[]; select: BlockPath | null } {
  if (effect === null || effect.kind !== "change") throw new Error(`expected a change, got ${JSON.stringify(effect)}`)
  const data = (effect.value as ReturnType<typeof value>)[0]!.data
  return { left: data["left"] as unknown[], right: data["right"] as unknown[], select: effect.select }
}

describe("two blocks fields on one block type", () => {
  it("selects the block of the field the path names", () => {
    expect(effectOf(blockSelectMessage("body", right(2)), ctx())).toEqual({ kind: "select", selection: { field: "body", path: right(2) } })
    // right has three blocks and left two: index 2 exists only in the field the path names.
    expect(effectOf(blockSelectMessage("body", left(2)), ctx())).toBeNull()
  })

  it("moves inside the field named and leaves the other list alone", () => {
    const moved = lists(effectOf(blockMoveMessage("body", right(0), right(2)), ctx()))
    expect(moved.right).toEqual([q("r1"), q("r2"), q("r0")])
    expect(moved.left).toEqual([n("l0"), n("l1")])
    expect(moved.select).toEqual(right(2))
    const other = lists(effectOf(blockMoveMessage("body", left(0), left(1)), ctx()))
    expect(other.left).toEqual([n("l1"), n("l0")])
    expect(other.right).toEqual([q("r0"), q("r1"), q("r2")])
  })

  it("duplicates and deletes in the field named", () => {
    const copied = lists(effectOf(blockDuplicateMessage("body", right(1)), ctx()))
    expect(copied.right).toEqual([q("r0"), q("r1"), q("r1"), q("r2")])
    expect(copied.left).toHaveLength(2)
    expect(copied.select).toEqual(right(2))
    const removed = lists(effectOf(blockDeleteMessage("body", left(0)), ctx()))
    expect(removed.left).toEqual([n("l1")])
    expect(removed.right).toHaveLength(3)
  })

  it("inserts into the field named, and offers that field's block types", () => {
    expect(addableTypes(ctx(), { field: "body", at: left(0) }).map((t) => t.name)).toEqual(["note"])
    expect(addableTypes(ctx(), { field: "body", at: right(0) }).map((t) => t.name)).toEqual(["quote"])
    const added = lists(insertEffect(ctx(), { field: "body", at: right(1) }, "quote"))
    expect(added.right).toEqual([q("r0"), { type: "quote", data: {} }, q("r1"), q("r2")])
    expect(added.left).toHaveLength(2)
    expect(added.select).toEqual(right(1))
    expect(effectOf(blockAddMessage("body", right(3)), ctx())).toEqual({ kind: "add", field: "body", at: right(3) })
  })

  it("binds the list of the field named, so the form edits that one", () => {
    expect(listBinding(BODY, value(), right(0), "en")?.config.name).toBe("right")
    expect(listBinding(BODY, value(), left(0), "en")?.config.name).toBe("left")
    const written = listBinding(BODY, value(), right(0), "en")?.set([q("only")])
    const data = (written as ReturnType<typeof value>)[0]!.data
    expect(data["right"]).toEqual([q("only")])
    expect(data["left"]).toEqual([n("l0"), n("l1")])
  })
})

describe("a path naming a field the block type does not have", () => {
  const wrong = (index: number): BlockPath => blockPathOf("body", 0, { field: "middle", index })
  const hidden = (index: number): BlockPath => blockPathOf("body", 0, { field: "spare", index })

  it("is refused for every action, however the index would fit", () => {
    for (const path of [wrong(0), hidden(0)]) {
      expect(effectOf(blockSelectMessage("body", path), ctx())).toBeNull()
      expect(effectOf(blockMoveMessage("body", path, path), ctx())).toBeNull()
      expect(effectOf(blockDuplicateMessage("body", path), ctx())).toBeNull()
      expect(effectOf(blockDeleteMessage("body", path), ctx())).toBeNull()
      expect(effectOf(blockAddMessage("body", path), ctx())).toBeNull()
      expect(insertEffect(ctx(), { field: "body", at: path }, "note")).toBeNull()
      expect(addableTypes(ctx(), { field: "body", at: path })).toEqual([])
      expect(listBinding(BODY, value(), path, "en")).toBeNull()
    }
  })

  it("is refused when the top step names another field than the message", () => {
    expect(effectOf(blockSelectMessage("body", blockPathOf("elsewhere", 0)), ctx())).toBeNull()
  })

  it("refuses a move from one blocks field into the other", () => {
    expect(effectOf(blockMoveMessage("body", left(0), right(1)), ctx())).toBeNull()
    expect(effectOf(blockMoveMessage("body", right(1), left(0)), ctx())).toBeNull()
  })
})
