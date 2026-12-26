import { describe, expect, it } from "vitest"
import { insertAtMessage } from "@supatype/client/bindings"
import { effectOf, type CanvasContext } from "../src/lib/canvas-actions.js"
import { testField } from "./support.js"
import { np } from "./support-nested-blocks.js"

/** The line at the end of a page's block list asks for the default text block, or the picker where there is none. */

const HERO = { name: "hero", label: "Hero", fields: [testField({ name: "title" })] }
const PROSE = { name: "prose", label: "Prose", fields: [testField({ name: "body", widget: "richtext" })] }
const hero = { type: "hero", data: { title: "Hello" } }
const end = insertAtMessage("body", np(1), 40, 12, { default: true })

function ctx(blockTypes: unknown[], canWrite = true): CanvasContext {
  const field = testField({ name: "body", widget: "blocks", options: { blockTypes } })
  return { fields: [field], values: { body: [hero] }, locale: "en", canWrite }
}

describe("the default block asked for by the page", () => {
  it("adds the field's first text block at the end and selects it", () => {
    expect(effectOf(end, ctx([HERO, PROSE]))).toEqual({
      kind: "change",
      field: "body",
      value: [hero, { type: "prose", data: {} }],
      select: np(1),
    })
  })

  it("opens the picker where the line is when the field has no text block", () => {
    expect(effectOf(end, ctx([HERO]))).toEqual({ kind: "add", field: "body", at: np(1), point: { x: 40, y: 12 } })
  })

  it("opens the picker when the page asks for a choice, text block or not", () => {
    expect(effectOf(insertAtMessage("body", np(1), 40, 12), ctx([PROSE]))).toMatchObject({ kind: "add" })
  })

  it("adds nothing for a reader", () => {
    expect(effectOf(end, ctx([PROSE], false))).toBeNull()
  })
})
