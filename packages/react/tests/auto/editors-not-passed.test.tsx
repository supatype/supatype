// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { CodeInput } from "../../src/auto/inputs/CodeInput.js"
import { JsonInput } from "../../src/auto/inputs/JsonInput.js"
import { RichTextInput } from "../../src/auto/inputs/RichTextInput.js"
import { XmlInput } from "../../src/auto/inputs/XmlInput.js"
import { type AutoParts, AutoPartsProvider, useAutoParts } from "../../src/auto/parts.js"
import { editors } from "../../src/auto/editors.js"
import { editorsLoaded, inputProps, isolateEachTest, partOf, showInput, testField } from "./support.js"

/**
 * An app that does not pass `editors` to the provider gets plain text boxes for the code, JSON, XML
 * and rich text inputs, with nothing loaded, and a console line that says both what to install and
 * what to import. Nothing here mocks CodeMirror or Lexical: they are installed, and still not used.
 */

isolateEachTest()

const SAVED = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Saved words", detail: 0, format: 0, mode: "normal", style: "" }] }] } }

const linesAbout = (warn: { mock: { calls: unknown[][] } }, name: string): string[] =>
  warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(name))

describe("the inputs when the app passed no editors", () => {
  it("draw plain text boxes for code, JSON and XML, and say once how to switch CodeMirror on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { container } = await showInput(
      <>
        <JsonInput {...inputProps(testField({ name: "a", widget: "json" }), { a: 1 })} />
        <XmlInput {...inputProps(testField({ name: "b", widget: "xml" }), "<a/>")} />
        <CodeInput {...inputProps(testField({ name: "c", widget: "code" }), { lang: "sql", source: "select 1" })} />
      </>,
    )
    await editorsLoaded()
    const boxes = Array.from(container.querySelectorAll("textarea"))
    expect(boxes.map((b) => b.value)).toEqual([JSON.stringify({ a: 1 }, null, 2), "<a/>", "select 1"])
    expect(boxes.map(partOf)).toEqual(["Textarea", "Textarea", "Textarea"])
    expect(container.querySelector(".cm-editor")).toBeNull()
    const lines = linesAbout(warn, "CodeMirror")
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("npm install codemirror")
    expect(lines[0]).toContain('import { editors } from "@supatype/react/auto/editors"')
    expect(lines[0]).toContain("<AutoPartsProvider editors={editors}>")
  })

  it("draws a plain text box for rich text, and says once how to switch Lexical on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { container } = await showInput(<RichTextInput {...inputProps(testField({ name: "abstract", widget: "richtext" }), SAVED)} />)
    await editorsLoaded()
    expect(container.querySelector("textarea")?.value).toBe("Saved words")
    expect(container.querySelector("[contenteditable]")).toBeNull()
    const lines = linesAbout(warn, "Lexical")
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("npm install lexical")
    expect(lines[0]).toContain('import { editors } from "@supatype/react/auto/editors"')
  })
})

describe("a nested provider", () => {
  it("keeps the editors of the provider above when it passes none of its own", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const ui = <AutoPartsProvider><JsonInput {...inputProps(testField({ name: "a", widget: "json" }), { a: 1 })} /></AutoPartsProvider>
    const { container } = await showInput(ui, { editors })
    await editorsLoaded()
    expect(container.querySelector(".cm-editor")).not.toBeNull()
  })
})

describe("a nested provider that passes only editors", () => {
  it("keeps the parts of the provider above", async () => {
    const Marker: AutoParts["Text"] = () => <span data-marker="outer" />
    const outer = { Text: Marker }
    const Probe = (): React.ReactElement => <span data-probe={useAutoParts().Text === Marker ? "outer" : "default"} />
    const ui = <AutoPartsProvider parts={outer}><AutoPartsProvider editors={editors}><Probe /></AutoPartsProvider></AutoPartsProvider>
    const { container } = await showInput(ui)
    expect(container.querySelector("[data-probe]")?.getAttribute("data-probe")).toBe("outer")
  })
})
