// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { MODEL_FIELD_WIDGETS, type ModelFieldWidget } from "@supatype/common/model-details"
import { InputForWidget } from "../../src/auto/inputs/FieldInput.js"
import { withWidget } from "../../src/auto/lib/widget-override.js"
import { act, elementOf, inputProps, isolateEachTest, settle, showInput, testField, type } from "./support.js"

/**
 * An app may draw a field with another input kind. Only kinds that read the saved value as it is
 * and write back exactly what was typed are allowed: every pair of kinds is either listed here and
 * leaves the value alone, or throws.
 */

isolateEachTest()

const ONE_LINE: ModelFieldWidget[] = ["text", "email", "url", "uuid", "slug", "color", "select"]
const ONE_LINE_AS: ModelFieldWidget[] = ["text", "email", "url", "uuid", "select", "textarea"]

type Pair = readonly [from: ModelFieldWidget, to: ModelFieldWidget]

const ALLOWED: Pair[] = [
  ...ONE_LINE.flatMap((from) => ONE_LINE_AS.filter((to) => to !== from).map((to): Pair => [from, to])),
  ["xml", "textarea"],
]

const isAllowed = (from: ModelFieldWidget, to: ModelFieldWidget): boolean => ALLOWED.some(([a, b]) => a === from && b === to)

const OPTIONS = { values: ["hello", "other"] }
const fieldOf = (widget: ModelFieldWidget) => testField({ name: "f", label: "F", widget, options: OPTIONS })
const valueOf = (from: ModelFieldWidget): string => (from === "xml" ? "<a>\n  <b/>\n</a>" : "hello")

async function pick(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
  await act(() => { setter?.call(select, value); select.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

const boxOf = (root: ParentNode): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement => {
  const el = root.querySelector("#field-f")
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el
  throw new Error("no box was drawn")
}

describe("drawing a field with another input kind", () => {
  it.each(ALLOWED)("%s drawn as %s shows the saved value unchanged and writes only what is typed", async (from, to) => {
    const value = valueOf(from)
    const p = inputProps(withWidget(fieldOf(from), to), value)
    const { container } = await showInput(<InputForWidget {...p} />)
    const box = boxOf(container)
    expect(box.value).toBe(value)
    expect(p.onChange).not.toHaveBeenCalled()
    if (box instanceof HTMLSelectElement) {
      await pick(box, "other")
      expect(p.onChange).toHaveBeenLastCalledWith("other")
    } else {
      await type(box, `${value}!`)
      expect(p.onChange).toHaveBeenLastCalledWith(`${value}!`)
    }
  })

  it("throws for every other pair of kinds, naming both", () => {
    const refused = MODEL_FIELD_WIDGETS.flatMap((from) => MODEL_FIELD_WIDGETS.filter((to) => to !== from && !isAllowed(from, to)).map((to): Pair => [from, to]))
    expect(refused.length).toBeGreaterThan(600)
    for (const [from, to] of refused) {
      expect(() => withWidget(fieldOf(from), to), `${from} as ${to}`).toThrow(`cannot be drawn as "${to}"`)
    }
  })

  it("refuses the pairs that lose a value", () => {
    expect(() => withWidget(fieldOf("text"), "slug")).toThrow('cannot be drawn as "slug"')
    expect(() => withWidget(fieldOf("textarea"), "text")).toThrow('cannot be drawn as "text"')
    expect(() => withWidget(fieldOf("xml"), "email")).toThrow('cannot be drawn as "email"')
  })

  it("keeps a multi-line value's line breaks in a long text box", async () => {
    const value = "line one\nline two"
    const p = inputProps(fieldOf("textarea"), value)
    const { container } = await showInput(<InputForWidget {...p} />)
    await type(elementOf(container, "#field-f", HTMLTextAreaElement), `${value}!`)
    expect(p.onChange).toHaveBeenLastCalledWith("line one\nline two!")
  })
})
