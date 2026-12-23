import type { BlockPath } from "@supatype/client/bindings"
import { blockEntriesOf, type BlockEntry } from "../src/lib/block-ops.js"
import { testField } from "./support.js"
import type { FieldConfig } from "../src/config.js"

/**
 * A blocks field three levels deep, in the admin-config shape the engine emits: each nested blocks
 * field carries its own `options.blockTypes`. `deep` holds blocks of its own, so at the third level
 * it is the one type the add menu must not offer.
 */
const note = { name: "note", label: "Note", fields: [testField({ name: "text" })] }
const deep = {
  name: "deep",
  label: "Deep",
  fields: [testField({ name: "inner", widget: "blocks", options: { blockTypes: [note] } })],
}
const tabs = {
  name: "tabs",
  label: "Tabs",
  fields: [testField({ name: "panes", widget: "blocks", options: { blockTypes: [note, deep] } })],
}
const card = { name: "card", label: "Card", preview: { title: "title" }, fields: [testField({ name: "title" })] }
const columns = {
  name: "columns",
  label: "Columns",
  fields: [testField({ name: "cells", widget: "blocks", options: { blockTypes: [card, tabs] } })],
}
const hero = { name: "hero", label: "Hero", fields: [testField({ name: "heading" })] }

export const NESTED_BODY: FieldConfig = testField({ name: "body", widget: "blocks", options: { blockTypes: [hero, columns] } })

type NestedBlock = { type: string; data: Record<string, unknown> }

/** The page of the nested fixture, with `extraPanes` after the two notes in the tabs. */
function nestedPage(extraPanes: NestedBlock[]): NestedBlock[] {
  const panes = [{ type: "note", data: { text: "one" } }, { type: "note", data: { text: "two" } }, ...extraPanes]
  return [
    { type: "hero", data: { heading: "Hi" } },
    {
      type: "columns",
      data: {
        cells: [
          { type: "card", data: { title: "A" } },
          { type: "tabs", data: { panes } },
        ],
      },
    },
  ]
}

/** One page: a hero, then columns holding a card and tabs, whose panes hold two notes. */
export function nestedValue(): NestedBlock[] {
  return nestedPage([])
}

/** `nestedValue()` with a `deep` block in the tabs, holding a note: a block four levels down, which the engine refuses. */
export function tooDeepValue(): NestedBlock[] {
  const deepBlock = { type: "deep", data: { inner: [{ type: "note", data: { text: "four" } }, { type: "note", data: { text: "five" } }] } }
  return nestedPage([deepBlock])
}

/** The blocks a value holds, or a thrown error when it is not a list of blocks. */
export function blocksOf(value: unknown): BlockEntry[] {
  const blocks = blockEntriesOf(value)
  if (!Array.isArray(value) || blocks.length !== value.length) throw new Error(`expected a list of blocks, got ${JSON.stringify(value)}`)
  return blocks
}

/** The blocks in `field` of `block`, or a thrown error when the block or the list is missing. */
export function childrenOf(block: BlockEntry | undefined, field: string): BlockEntry[] {
  if (block === undefined) throw new Error(`no block to read ${field} from`)
  return blocksOf(block.data[field])
}

/** The panes of the tabs in a nested page: body[1].cells[1].panes. */
export function panesOf(value: unknown): BlockEntry[] {
  return childrenOf(childrenOf(blocksOf(value)[1], "cells")[1], "panes")
}

/** The text of each pane of the tabs in a nested page. */
export function paneTexts(value: unknown): unknown[] {
  return panesOf(value).map((pane) => pane.data["text"])
}

/** The blocks field each level of the nested fixture lives in, outermost first. */
const NESTED_FIELDS = ["body", "cells", "panes", "inner"] as const

/** The path to a block of the nested fixture from its indexes: `np(1, 1, 0)` is body[1].cells[1].panes[0]. */
export function np(...indexes: number[]): BlockPath {
  return indexes.map((index, depth) => ({ field: NESTED_FIELDS[depth] ?? "inner", index }))
}
