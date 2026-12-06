// @vitest-environment jsdom
import React from "react"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { InputPartsProvider } from "../../src/auto/inputs/parts.js"
import { INPUT_CASES, editorReady, elementOfCase, rows } from "./all-inputs.js"
import { isolateEachTest, showInput, until } from "./support.js"
import { probeParts } from "./probe-parts.js"

/**
 * An app may hand the inputs another set of basic parts. Every input drawn with a set whose parts
 * are bare `div`s names each part it draws, and holds no button, text box, select or text area of
 * its own: whatever a person can press or type into came from a part.
 */

isolateEachTest()

// jsdom measures nothing; CodeMirror asks for text rectangles when it lays out, so it is given none.
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})

/** The warning React gives a part that is handed a ref and does not forward it: the probes are bare, and say so once per part. */
function ignoreRefWarnings(): void {
  const log = console.error.bind(console)
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    if (!String(args[0]).includes("cannot be given refs")) log(...args)
  })
}

const NATIVE_CONTROLS = "button, input, select, textarea"

describe("an input drawn with another set of parts", () => {
  it("covers all 22 inputs", () => {
    expect(new Set(INPUT_CASES.map((c) => c.name.replace(/ \(.*\)$/, ""))).size).toBe(22)
  })

  it.each(INPUT_CASES)("draws $name only through the swapped parts", async (c) => {
    ignoreRefWarnings()
    const { container } = await showInput(<InputPartsProvider parts={probeParts}>{elementOfCase(c)}</InputPartsProvider>, {
      parts: probeParts,
      ...(c.models !== undefined && { models: c.models }),
      rules: [rows],
    })
    await until(() => editorReady(container, c))
    const drawn = new Set(Array.from(container.querySelectorAll("[data-swapped]"), (el) => el.getAttribute("data-swapped")))
    for (const part of c.parts) expect(drawn, `${part} was drawn by ${c.name}`).toContain(part)
    expect(Array.from(container.querySelectorAll(NATIVE_CONTROLS), (el) => el.tagName)).toEqual([])
    expect(container.querySelector("[data-part]")).toBeNull()
  })
})
