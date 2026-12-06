// @vitest-environment jsdom
import React from "react"
import { beforeAll, describe, expect, it } from "vitest"
import { $getRoot, $isTextNode, type LexicalEditor } from "lexical"
import { CodeInput } from "../../src/auto/inputs/CodeInput.js"
import { JsonInput } from "../../src/auto/inputs/JsonInput.js"
import { RichTextInput } from "../../src/auto/inputs/RichTextInput.js"
import { XmlInput } from "../../src/auto/inputs/XmlInput.js"
import { act, button, click, elementOf, inputProps, isolateEachTest, partOf, settle, showInput, testField, until } from "./support.js"

/** With CodeMirror and Lexical installed, the code, JSON, XML and rich text inputs load them on first use and edit with them. */

isolateEachTest()

// jsdom measures nothing; CodeMirror asks for text rectangles when it lays out, so it is given none.
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})

const SAVED = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Saved words", detail: 0, format: 0, mode: "normal", style: "" }] }] } }

describe("the code editors, once loaded", () => {
  it.each([
    ["json", <JsonInput key="j" {...inputProps(testField({ name: "data", widget: "json" }), { a: 1 })} />, '"a": 1'],
    ["xml", <XmlInput key="x" {...inputProps(testField({ name: "data", widget: "xml" }), "<a>text</a>")} />, "<a>text</a>"],
    ["code", <CodeInput key="c" {...inputProps(testField({ name: "data", widget: "code" }), { lang: "sql", source: "select 1" })} />, "select 1"],
  ])("draw a %s field with CodeMirror, showing the value", async (_, ui, text) => {
    const { container } = await showInput(ui)
    await until(() => container.querySelector(".cm-editor") !== null)
    expect(container.querySelector(".cm-editor")).not.toBeNull()
    expect(container.querySelector(".cm-content")?.textContent).toContain(text)
    expect(container.querySelector("textarea")).toBeNull()
  })

  it("names the editing area for the field", async () => {
    const { container } = await showInput(<JsonInput {...inputProps(testField({ name: "data", label: "Payload", widget: "json" }), null)} />)
    await until(() => container.querySelector(".cm-editor") !== null)
    expect(container.querySelector(".cm-content")?.getAttribute("aria-label")).toBe("Payload")
  })

  it("makes the editing area read only on a read-only field", async () => {
    const { container } = await showInput(<JsonInput {...inputProps(testField({ name: "data", widget: "json" }), { a: 1 }, { readOnly: true })} />)
    await until(() => container.querySelector(".cm-editor") !== null)
    expect(container.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("false")
  })
})

describe("the rich text input, once Lexical is loaded", () => {
  const CONFIG = testField({ name: "abstract", widget: "richtext" })

  /** Whether `value` is a Lexical editor: what Lexical keeps on the element it edits. */
  function isEditor(value: unknown): value is LexicalEditor {
    return typeof value === "object" && value !== null && "update" in value && "dispatchCommand" in value
  }

  function editorOf(container: HTMLElement): LexicalEditor {
    const editor: unknown = Reflect.get(elementOf(container, "[contenteditable]", HTMLElement), "__lexicalEditor")
    if (!isEditor(editor)) throw new Error("no Lexical editor")
    return editor
  }

  it("shows the saved text in a named toolbar of buttons", async () => {
    const { container } = await showInput(<RichTextInput {...inputProps(CONFIG, SAVED)} />)
    await until(() => container.querySelector("[role=toolbar]") !== null)
    expect(container.querySelector("[contenteditable]")?.textContent).toBe("Saved words")
    const toolbar = container.querySelector("[role=toolbar]")
    expect(toolbar?.getAttribute("aria-label")).toBe("Formatting")
    const bold = button(container, "Bold")
    expect(partOf(bold)).toBe("IconButton")
    expect(toolbar?.contains(bold)).toBe(true)
  })

  it("does not report loading the saved value as an edit", async () => {
    const p = inputProps(CONFIG, SAVED)
    const { container } = await showInput(<RichTextInput {...p} />)
    await until(() => container.querySelector("[role=toolbar]") !== null)
    await settle()
    expect(p.onChange).not.toHaveBeenCalled()
  })

  // Its buttons acted on mouse down only, so Enter or Space on a focused button did nothing.
  it("formats the selection from a click, which is what Enter and Space send", async () => {
    const p = inputProps(CONFIG, SAVED)
    const { container } = await showInput(<RichTextInput {...p} />)
    await until(() => container.querySelector("[role=toolbar]") !== null)
    const editor = editorOf(container)
    await act(() => {
      editor.update(() => {
        const text = $getRoot().getFirstDescendant()
        if ($isTextNode(text)) text.select(0, text.getTextContentSize())
      })
    })
    await settle()
    await click(button(container, "Bold"))
    expect(JSON.stringify(p.onChange.mock.lastCall?.[0])).toContain('"format":1')
  })

  it("has no toolbar and cannot be edited on a read-only field", async () => {
    const { container } = await showInput(<RichTextInput {...inputProps(CONFIG, SAVED, { readOnly: true })} />)
    await until(() => container.querySelector("[contenteditable]") !== null)
    expect(container.querySelector("[role=toolbar]")).toBeNull()
    expect(container.querySelector("[contenteditable]")?.getAttribute("contenteditable")).toBe("false")
  })
})
