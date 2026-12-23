import type { BlockPath } from "@supatype/client/bindings"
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

/** One page: a hero, then columns holding a card and tabs, whose panes hold two notes. */
export function nestedValue(): Array<{ type: string; data: Record<string, unknown> }> {
  return [
    { type: "hero", data: { heading: "Hi" } },
    {
      type: "columns",
      data: {
        cells: [
          { type: "card", data: { title: "A" } },
          { type: "tabs", data: { panes: [{ type: "note", data: { text: "one" } }, { type: "note", data: { text: "two" } }] } },
        ],
      },
    },
  ]
}

/** `nestedValue()` with a `deep` block in the tabs, holding a note: a block four levels down, which the engine refuses. */
export function tooDeepValue(): ReturnType<typeof nestedValue> {
  const value = nestedValue()
  const tabs = (value[1]!.data["cells"] as typeof value)[1]!
  ;(tabs.data["panes"] as typeof value).push({ type: "deep", data: { inner: [{ type: "note", data: { text: "four" } }, { type: "note", data: { text: "five" } }] } })
  return value
}

/** The blocks field each level of the nested fixture lives in, outermost first. */
const NESTED_FIELDS = ["body", "cells", "panes", "inner"] as const

/** The path to a block of the nested fixture from its indexes: `np(1, 1, 0)` is body[1].cells[1].panes[0]. */
export function np(...indexes: number[]): BlockPath {
  return indexes.map((index, depth) => ({ field: NESTED_FIELDS[depth] ?? "inner", index }))
}
