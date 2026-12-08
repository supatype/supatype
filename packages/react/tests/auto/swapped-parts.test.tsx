// @vitest-environment jsdom
import React from "react"
import { editors } from "../../src/auto/editors.js"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { AutoPartsProvider, type AutoParts } from "../../src/auto/parts.js"
import { FileFieldInput } from "../../src/auto/inputs/FileFieldInput.js"
import { RelationInput } from "../../src/auto/inputs/RelationInput.js"
import { FieldInput } from "../../src/auto/inputs/FieldInput.js"
import { INPUT_CASES, elementOfCase, rows, type InputCase } from "./all-inputs.js"
import { act, advance, click, isolateEachTest, showInput, editorsLoaded } from "./support.js"
import { probeParts, recordingParts, type BoxCall } from "./probe-parts.js"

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

/** Every input that draws a box through the Input, Textarea or Select part. A point has two boxes, each with the name of its own coordinate. */
const LABELLED = INPUT_CASES.filter((c) => ["Input", "Textarea", "Select"].some((part) => c.parts.includes(part)) || ["JsonInput", "XmlInput", "CodeInput", "RichTextInput"].includes(c.name))
  .filter((c) => c.name !== "GeoPointInput")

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

  it.each(LABELLED)("hands the field's label to the swapped part that draws the box of $name", async (c) => {
    const calls: BoxCall[] = []
    const parts = recordingParts(calls)
    await showInput(<AutoPartsProvider parts={parts}>{elementOfCase(c)}</AutoPartsProvider>, { parts, rules: [rows] })
    await editorsLoaded()
    const label = c.props.config.label
    expect(calls.filter((call) => call.label === label).length, `no box of ${c.name} was given the label "${label}"; it got ${JSON.stringify(calls.map((call) => call.label))}`).toBeGreaterThan(0)
  })

  it("hands the label of a field drawn through FieldInput with another label to the swapped box", async () => {
    const calls: BoxCall[] = []
    const parts = recordingParts(calls)
    const config = INPUT_CASES[0]?.props.config ?? (() => { throw new Error("no case") })()
    await showInput(
      <AutoPartsProvider parts={parts}><FieldInput config={config} value="x" onChange={() => undefined} readOnly={false} display={{ label: "Headline", prefix: "No.", suffix: "chars" }} /></AutoPartsProvider>,
      { parts },
    )
    expect(calls).toEqual([{ part: "Input", label: "Headline", prefix: "No.", suffix: "chars" }])
  })

  it("hands a button's icon to the swapped Button as `icon`, leaving its children as the text alone", async () => {
    const calls: { icon: React.ReactNode; children: React.ReactNode }[] = []
    const Button: AutoParts["Button"] = React.forwardRef(({ icon, children, onClick }, ref) => {
      calls.push({ icon, children })
      return <button ref={ref} type="button" data-swapped="Button" onClick={onClick}>{children}</button>
    })
    const parts = { ...probeParts, Button }
    const c = INPUT_CASES.find((x) => x.name === "BlocksInput")
    if (c === undefined) throw new Error("no blocks case")
    const { container } = await showInput(<AutoPartsProvider parts={parts}>{elementOfCase(c)}</AutoPartsProvider>, { parts })
    const add = Array.from(container.querySelectorAll("[data-swapped=Button]")).find((el) => el.textContent === "+ Add block")
    if (add === undefined) throw new Error("no Add block button")
    await click(add)
    const hero = calls.filter((call) => call.children === "Hero")
    expect(hero.length).toBeGreaterThan(0)
    expect(hero.every((call) => React.isValidElement(call.icon))).toBe(true)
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
