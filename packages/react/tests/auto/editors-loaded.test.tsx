// @vitest-environment jsdom
import React from "react"
import { beforeAll, describe, expect, it } from "vitest"
import { $getRoot, $isTextNode, type LexicalEditor } from "lexical"
import { OPEN_IMAGE_DIALOG_COMMAND } from "@supatype/editor"
import { RichTextImageBucketContext, RichTextImageHostsContext } from "../../src/auto/inputs/editors/context.js"
import { editors } from "../../src/auto/editors.js"
import { CodeInput } from "../../src/auto/inputs/CodeInput.js"
import { JsonInput } from "../../src/auto/inputs/JsonInput.js"
import { RichTextInput } from "../../src/auto/inputs/RichTextInput.js"
import { XmlInput } from "../../src/auto/inputs/XmlInput.js"
import { act, button, choose, click, elementOf, inputProps, isolateEachTest, partOf, settle, showInput, testField, type, editorsLoaded } from "./support.js"

/** With CodeMirror and Lexical installed, the code, JSON, XML and rich text inputs load them on first use and edit with them. */

isolateEachTest()

// jsdom measures nothing; CodeMirror asks for text rectangles when it lays out, so it is given none.
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})

/** Whether `value` is a Lexical editor: what Lexical keeps on the element it edits. */
function isEditor(value: unknown): value is LexicalEditor {
  return typeof value === "object" && value !== null && "update" in value && "dispatchCommand" in value
}

function editorOf(container: HTMLElement): LexicalEditor {
  const editor: unknown = Reflect.get(elementOf(container, "[contenteditable]", HTMLElement), "__lexicalEditor")
  if (!isEditor(editor)) throw new Error("no Lexical editor")
  return editor
}

const SAVED = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Saved words", detail: 0, format: 0, mode: "normal", style: "" }] }] } }

describe("the code editors, once loaded", () => {
  it.each([
    ["json", <JsonInput key="j" {...inputProps(testField({ name: "data", widget: "json" }), { a: 1 })} />, '"a": 1'],
    ["xml", <XmlInput key="x" {...inputProps(testField({ name: "data", widget: "xml" }), "<a>text</a>")} />, "<a>text</a>"],
    ["code", <CodeInput key="c" {...inputProps(testField({ name: "data", widget: "code" }), { lang: "sql", source: "select 1" })} />, "select 1"],
  ])("draw a %s field with CodeMirror, showing the value", async (_, ui, text) => {
    const { container } = await showInput(ui, { editors })
    await editorsLoaded()
    expect(container.querySelector(".cm-editor")).not.toBeNull()
    expect(container.querySelector(".cm-content")?.textContent).toContain(text)
    expect(container.querySelector("textarea")).toBeNull()
  })

  it("names the editing area for the field", async () => {
    const { container } = await showInput(<JsonInput {...inputProps(testField({ name: "data", label: "Payload", widget: "json" }), null)} />, { editors })
    await editorsLoaded()
    expect(container.querySelector(".cm-content")?.getAttribute("aria-label")).toBe("Payload")
  })

  it("makes the editing area read only on a read-only field", async () => {
    const { container } = await showInput(<JsonInput {...inputProps(testField({ name: "data", widget: "json" }), { a: 1 }, { readOnly: true })} />, { editors })
    await editorsLoaded()
    expect(container.querySelector(".cm-content")?.getAttribute("contenteditable")).toBe("false")
  })
})

describe("the rich text input, once Lexical is loaded", () => {
  const CONFIG = testField({ name: "abstract", widget: "richtext" })

  it("shows the saved text in a named toolbar of buttons", async () => {
    const { container } = await showInput(<RichTextInput {...inputProps(CONFIG, SAVED)} />, { editors })
    await editorsLoaded()
    expect(container.querySelector("[contenteditable]")?.textContent).toBe("Saved words")
    const toolbar = container.querySelector("[role=toolbar]")
    expect(toolbar?.getAttribute("aria-label")).toBe("Formatting")
    const bold = button(container, "Bold")
    expect(partOf(bold)).toBe("IconButton")
    expect(toolbar?.contains(bold)).toBe(true)
  })

  it("does not report loading the saved value as an edit", async () => {
    const p = inputProps(CONFIG, SAVED)
    const { container } = await showInput(<RichTextInput {...p} />, { editors })
    await editorsLoaded()
    await settle()
    expect(p.onChange).not.toHaveBeenCalled()
  })

  // Its buttons acted on mouse down only, so Enter or Space on a focused button did nothing.
  it("formats the selection from a click, which is what Enter and Space send", async () => {
    const p = inputProps(CONFIG, SAVED)
    const { container } = await showInput(<RichTextInput {...p} />, { editors })
    await editorsLoaded()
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
    const { container } = await showInput(<RichTextInput {...inputProps(CONFIG, SAVED, { readOnly: true })} />, { editors })
    await editorsLoaded()
    expect(container.querySelector("[role=toolbar]")).toBeNull()
    expect(container.querySelector("[contenteditable]")?.getAttribute("contenteditable")).toBe("false")
  })
})

describe("an image in an AutoForm rich text field", () => {
  const CONFIG = testField({ name: "abstract", widget: "richtext" })

  it("is uploaded into the form's imageBucket under the field's name, as the signed-in person", async () => {
    const p = inputProps(CONFIG, SAVED)
    const ui = <RichTextImageBucketContext.Provider value="media"><RichTextInput {...p} /></RichTextImageBucketContext.Provider>
    const { container, sent } = await showInput(ui, { editors })
    await editorsLoaded()
    await act(() => { editorOf(container).dispatchCommand(OPEN_IMAGE_DIALOG_COMMAND, undefined) })
    await settle()
    const dialog = elementOf(document.body, "[role=dialog]", HTMLElement)
    await choose(elementOf(dialog, "input[type=file]", HTMLInputElement), [new File(["x"], "door.jpg", { type: "image/jpeg" })])
    const upload = sent.find((r) => r.method === "POST" && r.url.pathname.includes("/storage/v1/object/"))
    expect(upload?.url.pathname).toMatch(/\/storage\/v1\/object\/media\/abstract\/\d+-door\.jpg$/)
    expect(upload?.authorization).toMatch(/^Bearer /)
    await type(elementOf(dialog, "#su-richtext-image-alt", HTMLInputElement), "A red door")
    await click(button(dialog, "Insert"))
    await settle()
    const saved = JSON.stringify(p.onChange.mock.lastCall?.[0])
    expect(saved).toContain('"type":"image"')
    expect(saved).toContain('"bucket":"media"')
    expect(saved).toContain('"altText":"A red door"')
  })

  it("offers no image when the form names no bucket", async () => {
    const { container } = await showInput(<RichTextInput {...inputProps(CONFIG, SAVED)} />, { editors })
    await editorsLoaded()
    await act(() => { editorOf(container).dispatchCommand(OPEN_IMAGE_DIALOG_COMMAND, undefined) })
    await settle()
    expect(document.body.querySelector("[role=dialog]")).toBeNull()
  })

  it("offers an image link, and no upload, when the form names only imageHosts", async () => {
    const ui = <RichTextImageHostsContext.Provider value={["images.unsplash.com"]}><RichTextInput {...inputProps(CONFIG, SAVED)} /></RichTextImageHostsContext.Provider>
    const { container } = await showInput(ui, { editors })
    await editorsLoaded()
    await act(() => { editorOf(container).dispatchCommand(OPEN_IMAGE_DIALOG_COMMAND, undefined) })
    await settle()
    const dialog = elementOf(document.body, "[role=dialog]", HTMLElement)
    expect(dialog.querySelector("#su-richtext-image-link")).not.toBeNull()
    expect(dialog.querySelector("input[type=file]")).toBeNull()
  })
})
