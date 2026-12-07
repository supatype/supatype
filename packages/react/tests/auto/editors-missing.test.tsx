// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { editors } from "../../src/auto/editors.js"
import { CodeInput } from "../../src/auto/inputs/CodeInput.js"
import { JsonInput } from "../../src/auto/inputs/JsonInput.js"
import { RichTextInput } from "../../src/auto/inputs/RichTextInput.js"
import { XmlInput } from "../../src/auto/inputs/XmlInput.js"
import { act, elementOf, inputProps, isolateEachTest, partOf, showInput, testField, type, editorsLoaded } from "./support.js"

/**
 * With the editors passed but CodeMirror and Lexical not installed, the four editor inputs still
 * work as plain text boxes, and the console is told once, in one line, which package to install.
 */

vi.mock("codemirror", () => { throw new Error("Cannot find package 'codemirror'") })

vi.mock("@lexical/react/LexicalComposer", () => { throw new Error("Cannot find package '@lexical/react'") })

isolateEachTest()

const SAVED = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Saved words", detail: 0, format: 0, mode: "normal", style: "" }] }] } }

const installLines = (warn: { mock: { calls: unknown[][] } }, name: string): string[] =>
  warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(name))

describe("the code, JSON and XML inputs without CodeMirror", () => {
  it("draw a plain Textarea with the value, and say once what to install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { container } = await showInput(
      <>
        <JsonInput {...inputProps(testField({ name: "a", widget: "json" }), { a: 1 })} />
        <XmlInput {...inputProps(testField({ name: "b", widget: "xml" }), "<a/>")} />
        <CodeInput {...inputProps(testField({ name: "c", widget: "code" }), { lang: "sql", source: "select 1" })} />
      </>,
      { editors },
    )
    await editorsLoaded()
    const boxes = Array.from(container.querySelectorAll("textarea"))
    expect(boxes.map((b) => b.value)).toEqual([JSON.stringify({ a: 1 }, null, 2), "<a/>", "select 1"])
    expect(boxes.map(partOf)).toEqual(["Textarea", "Textarea", "Textarea"])
    expect(container.querySelector(".cm-editor")).toBeNull()
    const lines = installLines(warn, "CodeMirror")
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("npm install codemirror")
  })

  it("keep a JSON value that is typed, and hand the form a parsed one on blur", async () => {
    const p = inputProps(testField({ name: "data", widget: "json" }), null)
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { container } = await showInput(<JsonInput {...p} />, { editors })
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    await type(box, '{"x": 2}')
    await act(() => { box.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
    expect(box.value).toBe('{"x": 2}')
    expect(p.onChange).toHaveBeenLastCalledWith({ x: 2 })
  })
})

describe("the rich text input without Lexical", () => {
  it("draws a plain Textarea with the saved text, and says once what to install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const p = inputProps(testField({ name: "abstract", widget: "richtext" }), SAVED)
    const { container } = await showInput(<RichTextInput {...p} />, { editors })
    await editorsLoaded()
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    expect(box.value).toBe("Saved words")
    expect(container.querySelector("[contenteditable]")).toBeNull()
    expect(installLines(warn, "Lexical")).toHaveLength(1)
    expect(installLines(warn, "Lexical")[0]).toContain("npm install lexical")
  })

  it("leaves a formatted document read only, so typing cannot flatten it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const formatted = JSON.parse(JSON.stringify(SAVED).replace('"format":0', '"format":1')) as unknown
    const { container } = await showInput(<RichTextInput {...inputProps(testField({ name: "abstract", widget: "richtext" }), formatted)} />, { editors })
    expect(elementOf(container, "textarea", HTMLTextAreaElement).readOnly).toBe(true)
  })

  it("hands the form a document of the typed text when the saved one is plain", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const p = inputProps(testField({ name: "abstract", widget: "richtext" }), null)
    const { container } = await showInput(<RichTextInput {...p} />, { editors })
    await type(elementOf(container, "textarea", HTMLTextAreaElement), "Hello")
    expect(JSON.stringify(p.onChange.mock.lastCall?.[0])).toContain("Hello")
  })
})
