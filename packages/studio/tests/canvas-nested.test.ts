import { describe, expect, it } from "vitest"
import type { BlockPath } from "@supatype/client/bindings"
import { blockAddMessage, blockDeleteMessage, blockDuplicateMessage, blockMoveMessage, blockSelectMessage } from "@supatype/client/bindings"
import { addableTypes, effectOf, insertEffect, type CanvasContext, type CanvasEffect } from "../src/lib/canvas-actions.js"
import { listBinding } from "../src/lib/block-tree.js"
import { NESTED_BODY, nestedValue, np, tooDeepValue } from "./support-nested-blocks.js"

function ctx(over: Partial<CanvasContext> = {}): CanvasContext {
  return { fields: [NESTED_BODY], values: { body: nestedValue() }, locale: "en", canWrite: true, ...over }
}

/** The value a `change` effect sets, at the path of blocks given as nested `data` keys. */
function changed(effect: CanvasEffect | null): { value: unknown; select: BlockPath | null } {
  if (effect === null || effect.kind !== "change") throw new Error(`expected a change, got ${JSON.stringify(effect)}`)
  return { value: effect.value, select: effect.select }
}

const TOO_DEEP = (): CanvasContext => ctx({ values: { body: tooDeepValue() } })

function texts(value: unknown): unknown[] {
  const body = value as ReturnType<typeof nestedValue>
  const tabs = (body[1]!.data["cells"] as ReturnType<typeof nestedValue>)[1]!
  return (tabs.data["panes"] as Array<{ data: { text?: string } }>).map((p) => p.data.text)
}

describe("select", () => {
  it.each([[np(1)], [np(1, 0)], [np(1, 1, 1)]])("selects the block at %j", (path: BlockPath) => {
    expect(effectOf(blockSelectMessage("body", path), ctx())).toEqual({ kind: "select", selection: { field: "body", path } })
  })

  it("answers nothing for a path that names no block, or runs through a block with no children", () => {
    expect(effectOf(blockSelectMessage("body", np(1, 5)), ctx())).toBeNull()
    expect(effectOf(blockSelectMessage("body", np(0, 0)), ctx())).toBeNull()
  })

  it("refuses a path past depth 3", () => {
    expect(effectOf(blockSelectMessage("body", np(1, 1, 2)), TOO_DEEP())).not.toBeNull()
    expect(effectOf(blockSelectMessage("body", np(1, 1, 2, 0)), TOO_DEEP())).toBeNull()
  })
})

describe("move, only within one parent list", () => {
  it("moves at depth 1, 2 and 3", () => {
    const top = changed(effectOf(blockMoveMessage("body", np(1), np(0)), ctx()))
    expect((top.value as Array<{ type: string }>).map((b) => b.type)).toEqual(["columns", "hero"])
    expect(top.select).toEqual(np(0))
    const mid = changed(effectOf(blockMoveMessage("body", np(1, 1), np(1, 0)), ctx()))
    const cells = ((mid.value as ReturnType<typeof nestedValue>)[1]!.data["cells"] as Array<{ type: string }>).map((c) => c.type)
    expect(cells).toEqual(["tabs", "card"])
    expect(mid.select).toEqual(np(1, 0))
    const low = changed(effectOf(blockMoveMessage("body", np(1, 1, 1), np(1, 1, 0)), ctx()))
    expect(texts(low.value)).toEqual(["two", "one"])
    expect(low.select).toEqual(np(1, 1, 0))
  })

  it("refuses a move to another parent, or to another depth", () => {
    expect(effectOf(blockMoveMessage("body", np(1, 0), np(0)), ctx())).toBeNull()
    expect(effectOf(blockMoveMessage("body", np(1, 1, 0), np(1, 0, 0)), ctx())).toBeNull()
    expect(effectOf(blockMoveMessage("body", np(1, 1, 0), np(1, 1)), ctx())).toBeNull()
  })

  it("refuses a move past depth 3", () => {
    expect(effectOf(blockMoveMessage("body", np(1, 1, 2, 0), np(1, 1, 2, 1)), TOO_DEEP())).toBeNull()
  })
})

describe("duplicate", () => {
  it("copies after the block at depth 1, 2 and 3 and selects the copy", () => {
    const top = changed(effectOf(blockDuplicateMessage("body", np(0)), ctx()))
    expect((top.value as unknown[]).length).toBe(3)
    expect(top.select).toEqual(np(1))
    const mid = changed(effectOf(blockDuplicateMessage("body", np(1, 0)), ctx()))
    expect(((mid.value as ReturnType<typeof nestedValue>)[1]!.data["cells"] as unknown[]).length).toBe(3)
    expect(mid.select).toEqual(np(1, 1))
    const low = changed(effectOf(blockDuplicateMessage("body", np(1, 1, 0)), ctx()))
    expect(texts(low.value)).toEqual(["one", "one", "two"])
    expect(low.select).toEqual(np(1, 1, 1))
  })

  it("refuses a path past depth 3", () => {
    expect(effectOf(blockDuplicateMessage("body", np(1, 1, 2, 0)), TOO_DEEP())).toBeNull()
  })
})

describe("delete", () => {
  it("removes the block at depth 1, 2 and 3 and selects nothing", () => {
    expect((changed(effectOf(blockDeleteMessage("body", np(0)), ctx())).value as unknown[]).length).toBe(1)
    const mid = changed(effectOf(blockDeleteMessage("body", np(1, 0)), ctx()))
    expect(((mid.value as ReturnType<typeof nestedValue>)[1]!.data["cells"] as unknown[]).length).toBe(1)
    const low = changed(effectOf(blockDeleteMessage("body", np(1, 1, 1)), ctx()))
    expect(texts(low.value)).toEqual(["one"])
    expect(low.select).toBeNull()
  })

  it("answers nothing for a block that is not there, and refuses past depth 3", () => {
    expect(effectOf(blockDeleteMessage("body", np(1, 1, 9)), ctx())).toBeNull()
    expect(effectOf(blockDeleteMessage("body", np(1, 1, 2, 0)), TOO_DEEP())).toBeNull()
  })

  it("leaves a sibling and the other levels untouched", () => {
    const low = changed(effectOf(blockDeleteMessage("body", np(1, 1, 0)), ctx()))
    expect((low.value as ReturnType<typeof nestedValue>)[0]).toEqual(nestedValue()[0])
    expect(texts(low.value)).toEqual(["two"])
  })
})

describe("add", () => {
  it("asks for a type at depth 1, 2 and 3", () => {
    expect(effectOf(blockAddMessage("body", np(1)), ctx())).toEqual({ kind: "add", field: "body", at: np(1) })
    expect(effectOf(blockAddMessage("body", np(1, 1)), ctx())).toEqual({ kind: "add", field: "body", at: np(1, 1) })
    expect(effectOf(blockAddMessage("body", np(1, 1, 2)), ctx())).toEqual({ kind: "add", field: "body", at: np(1, 1, 2) })
  })

  it("refuses an add past depth 3 or into a list that is not there", () => {
    expect(effectOf(blockAddMessage("body", np(1, 1, 2, 0)), TOO_DEEP())).toBeNull()
    expect(insertEffect(TOO_DEEP(), { field: "body", at: np(1, 1, 2, 0) }, "note")).toBeNull()
    expect(effectOf(blockAddMessage("body", np(0, 0)), ctx())).toBeNull()
  })

  it("inserts the picked type in the nested list and selects it", () => {
    const low = changed(insertEffect(ctx(), { field: "body", at: np(1, 1, 1) }, "note"))
    expect(texts(low.value)).toEqual(["one", undefined, "two"])
    expect(low.select).toEqual(np(1, 1, 1))
  })

  it("offers no block type that holds blocks at depth 3", () => {
    const at2 = addableTypes(ctx(), { field: "body", at: np(1, 1, 0) }).map((t) => t.name)
    expect(at2).toEqual(["note"])
    const at1 = addableTypes(ctx(), { field: "body", at: np(0) }).map((t) => t.name)
    expect(at1).toEqual(["hero", "columns"])
    const at2b = addableTypes(ctx(), { field: "body", at: np(1, 0) }).map((t) => t.name)
    expect(at2b).toEqual(["card", "tabs"])
  })

  it("refuses to insert a type holding blocks at depth 3", () => {
    expect(insertEffect(ctx(), { field: "body", at: np(1, 1, 0) }, "deep")).toBeNull()
  })
})

describe("a reader", () => {
  it("selects nested blocks and writes nothing", () => {
    const reader = ctx({ canWrite: false })
    expect(effectOf(blockSelectMessage("body", np(1, 1, 0)), reader)).not.toBeNull()
    expect(effectOf(blockDeleteMessage("body", np(1, 1, 0)), reader)).toBeNull()
  })
})

describe("listBinding", () => {
  it("reads and writes the list a nested path sits in", () => {
    const binding = listBinding(NESTED_BODY, nestedValue(), np(1, 1, 0), "en")
    expect(binding?.config.name).toBe("panes")
    expect(Array.isArray(binding?.value)).toBe(true)
    const written = binding?.set([{ type: "note", data: { text: "only" } }])
    expect(texts(written)).toEqual(["only"])
  })

  it("is null for a path that leaves the tree", () => {
    expect(listBinding(NESTED_BODY, nestedValue(), np(0, 0), "en")).toBeNull()
  })
})
