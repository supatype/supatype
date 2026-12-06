// @vitest-environment jsdom
import React from "react"
import { editors } from "../../src/auto/editors.js"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { AutoPartsProvider } from "../../src/auto/parts.js"
import { FileFieldInput } from "../../src/auto/inputs/FileFieldInput.js"
import { RelationInput } from "../../src/auto/inputs/RelationInput.js"
import { FieldInput } from "../../src/auto/inputs/FieldInput.js"
import { INPUT_CASES, elementOfCase, rows, type InputCase } from "./all-inputs.js"
import { act, advance, click, isolateEachTest, showInput, editorsLoaded } from "./support.js"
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

const NATIVE_CONTROLS = "button, input, select, textarea, label, img, a"

/** Drawings that put pictures, links, labels and small print on screen, which the cases at rest do not. */
const ALSO: InputCase[] = [
  { name: "ImageInput (a stored image)", props: { config: INPUT_CASES.find((c) => c.name === "ImageInput")?.props.config ?? (() => { throw new Error("no image case") })(), value: { bucket: "images", path: "a.png" } }, parts: ["Button"] },
  { name: "FileFieldInput (a stored file)", props: { config: INPUT_CASES.find((c) => c.name === "FileFieldInput")?.props.config ?? (() => { throw new Error("no file case") })(), value: { bucket: "files", path: "a.pdf", size: 2048 } }, parts: ["Button"] },
]

describe("an input drawn with another set of parts", () => {
  it("covers all 22 inputs", () => {
    expect(new Set(INPUT_CASES.map((c) => c.name.replace(/ \(.*\)$/, ""))).size).toBe(22)
  })

  it.each([...INPUT_CASES, ...ALSO])("draws $name only through the swapped parts", async (c) => {
    const { container } = await showInput(<AutoPartsProvider parts={probeParts}>{elementOfCase(c)}</AutoPartsProvider>, {
      parts: probeParts,
      editors,
      ...(c.models !== undefined && { models: c.models }),
      rules: [rows],
    })
    await editorsLoaded()
    const drawn = new Set(Array.from(container.querySelectorAll("[data-swapped]"), (el) => el.getAttribute("data-swapped")))
    for (const part of c.parts) expect(drawn, `${part} was drawn by ${c.name}`).toContain(part)
    expect(Array.from(container.querySelectorAll(NATIVE_CONTROLS), (el) => el.tagName)).toEqual([])
    expect(container.querySelector("[data-part]")).toBeNull()
  })

  it("draws the wrapper's label, mark and message through the swapped parts too", async () => {
    const config = { ...(INPUT_CASES[0]?.props.config ?? (() => { throw new Error("no case") })()), required: true, localized: true }
    const { container } = await showInput(
      <AutoPartsProvider parts={probeParts}><FieldInput config={config} value="x" onChange={() => undefined} readOnly={false} error="Too short" /></AutoPartsProvider>,
      { parts: probeParts },
    )
    expect(Array.from(container.querySelectorAll(NATIVE_CONTROLS), (el) => el.tagName)).toEqual([])
  })

  it("hands the ref of the file input to the swapped part, so Choose file reaches it", async () => {
    const c = INPUT_CASES.find((x) => x.name === "FileFieldInput")
    if (c === undefined) throw new Error("no file case")
    const { container } = await showInput(<FileFieldInput {...c.props} readOnly={false} onChange={() => undefined} />, { parts: probeParts })
    const fileInput = container.querySelector("[data-swapped=FileInput]")
    const choose = container.querySelector("[data-swapped=Button]")
    if (!fileInput || !choose) throw new Error("the file input or its button was not drawn")
    let clicked = 0
    fileInput.addEventListener("click", () => { clicked += 1 })
    await act(() => { if (choose instanceof HTMLElement) choose.click() })
    expect(clicked).toBe(1)
  })

  it("hands the ref of the search box to the swapped part, so opening the picker focuses it", async () => {
    const c = INPUT_CASES.find((x) => x.name === "RelationInput")
    if (c === undefined) throw new Error("no relation case")
    const { container } = await showInput(<RelationInput {...c.props} readOnly={false} onChange={() => undefined} />, { parts: probeParts, ...(c.models !== undefined && { models: c.models }), rules: [rows] })
    await click(container.querySelector("[data-swapped=FieldFrame]") ?? container)
    await advance(50)
    expect(document.activeElement?.getAttribute("data-swapped")).toBe("Input")
  })
})
