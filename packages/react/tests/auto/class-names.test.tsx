// @vitest-environment jsdom
import React from "react"
import { beforeAll, describe, expect, it } from "vitest"
import { FieldInput } from "../../src/auto/inputs/FieldInput.js"
import type { InputClassNames } from "../../src/auto/inputs/contract.js"
import { editors } from "../../src/auto/editors.js"
import { INPUT_CASES, elementOfCase, rows } from "./all-inputs.js"
import { HasManyInput } from "../../src/auto/inputs/HasManyInput.js"
import { advance, click, elementOf, inputProps, isolateEachTest, refusal, showInput, testField, editorsLoaded } from "./support.js"

/**
 * Every input takes a `className` for its outermost element and `classNames` for what is inside,
 * so an app styles an input from outside it. Each class given is found on the element it names.
 */

isolateEachTest()

beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})

const SLOTS: Required<InputClassNames> = { control: "slot-control", button: "slot-button", hint: "slot-hint", error: "slot-error", item: "slot-item" }

/** The slots each input has an element for when it is drawn at rest with the value in `all-inputs`. */
const AT_REST: Record<string, (keyof InputClassNames)[]> = {
  TextInput: ["control"],
  "TextInput (long text)": ["control"],
  BooleanInput: ["control"],
  NumberInput: ["control"],
  DateInput: ["control"],
  SelectInput: ["control"],
  ColorInput: ["control"],
  CurrencyInput: ["control"],
  SlugInput: ["control", "button"],
  DurationInput: ["control"],
  GeoPointInput: ["control"],
  DerivedTextInput: ["control", "button"],
  PublishInput: ["button"],
  ButtonInput: ["button"],
  JsonInput: ["control"],
  XmlInput: ["control"],
  CodeInput: ["control"],
  RichTextInput: ["control", "button"],
  FileFieldInput: ["button"],
  ImageInput: ["button"],
  RelationInput: ["control", "button"],
  HasManyInput: ["button", "item"],
  BlocksInput: ["button", "item"],
}

describe("the class names of an input", () => {
  it.each(INPUT_CASES)("$name puts className on its outermost element and each slot on its own", async (c) => {
    const value = c.name === "RelationInput" ? "t1" : c.props.value
    const { container } = await showInput(elementOfCase(c, { value, className: "root-class", classNames: SLOTS }), {
      ...(c.models !== undefined && { models: c.models }),
      editors,
      rules: [rows],
    })
    await editorsLoaded()
    if (c.name === "RelationInput") {
      await click(elementOf(container, "[role=combobox]", HTMLElement))
      await advance(50)
    }
    expect(container.firstElementChild?.classList.contains("root-class")).toBe(true)
    for (const slot of AT_REST[c.name] ?? []) {
      expect(container.querySelector(`.${SLOTS[slot]}`), `${c.name} has no .${SLOTS[slot]}`).not.toBeNull()
    }
  })

  it("every input is listed here", () => {
    expect(Object.keys(AT_REST).sort()).toEqual(INPUT_CASES.map((c) => c.name).sort())
  })
})

describe("a class the caller gives", () => {
  it("beats the default it conflicts with on an input's outermost element", async () => {
    const c = INPUT_CASES.find((x) => x.name === "ColorInput")
    if (c === undefined) throw new Error("no color case")
    const { container } = await showInput(elementOfCase(c, { value: c.props.value, className: "gap-6" }), { ...(c.models !== undefined && { models: c.models }), rules: [rows] })
    const root = container.firstElementChild
    expect([root?.classList.contains("gap-6"), root?.classList.contains("gap-2")]).toEqual([true, false])
  })
})

describe("the error slot", () => {
  it("styles the message a has-many field shows when its rows are refused", async () => {
    const c = INPUT_CASES.find((x) => x.name === "HasManyInput")
    if (c === undefined) throw new Error("no has-many case")
    const { container } = await showInput(<HasManyInput {...c.props} readOnly={false} onChange={() => undefined} classNames={SLOTS} />, {
      ...(c.models !== undefined && { models: c.models }),
      rules: [({ url }) => (url.pathname.includes("/rest/v1/") ? refusal(403, "permission denied") : null)],
    })
    expect(container.querySelector(".slot-error")?.textContent).toContain("permission denied")
  })
})

describe("the wrapper of an input", () => {
  it("takes class names for its own elements and for the input inside", async () => {
    const config = testField({ name: "title", label: "Title", required: true })
    const { container } = await showInput(
      <FieldInput {...inputProps(config, "x", { error: "Too short" })} className="w-root" classNames={{ label: "w-label", error: "w-error", inputRoot: "w-input", input: { control: "w-control" } }} />,
    )
    expect(container.firstElementChild?.classList.contains("w-root")).toBe(true)
    expect(container.querySelector("label")?.classList.contains("w-label")).toBe(true)
    expect(container.querySelector("[role=alert]")?.classList.contains("w-error")).toBe(true)
    expect(container.querySelector(".w-input")).not.toBeNull()
    expect(container.querySelector("#field-title")?.classList.contains("w-control")).toBe(true)
  })

  it("names the field, marks a required one, and points the label at the input", async () => {
    const config = testField({ name: "title", label: "Title", required: true })
    const { container } = await showInput(<FieldInput {...inputProps(config, "x")} />)
    const label = container.querySelector("label")
    expect(label?.textContent).toContain("Title")
    expect(label?.getAttribute("for")).toBe("field-title")
    expect(label?.querySelector("[aria-label=required]")).not.toBeNull()
  })
})
