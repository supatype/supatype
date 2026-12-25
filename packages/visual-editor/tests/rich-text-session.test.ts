// @vitest-environment jsdom
import { act } from "react"
import { $getRoot, createEditor, type LexicalEditor } from "lexical"
import { EDITOR_NODES } from "@supatype/editor"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SerializedEditorState } from "@supatype/editor/document"
import type { FieldLocation } from "../src/field-location.js"
import type { PageRichTextProps } from "../src/rich-text/PageRichText.js"
import { CaretRequest } from "../src/rich-text/caret.js"
import { EditSession, nodePath } from "../src/rich-text/edit-session.js"
import { doc, fakeContext, live, type FakeContext } from "./rich-text-fixtures.js"

const rendered: PageRichTextProps[] = []
vi.mock("../src/rich-text/PageRichText.js", () => ({
  PageRichText: (props: PageRichTextProps) => { rendered.push(props); return null },
}))

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

let frames: Array<() => void> = []
beforeEach(() => {
  rendered.length = 0
  frames = []
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb))
  vi.stubGlobal("cancelAnimationFrame", () => undefined)
})
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = "" })

const latest = (): PageRichTextProps => {
  const props = rendered.at(-1)
  if (props === undefined) throw new Error("nothing rendered")
  return props
}

function headless(document: SerializedEditorState): LexicalEditor {
  const editor = createEditor({ nodes: [...EDITOR_NODES], onError: (error) => { throw error } })
  editor.setEditorState(editor.parseEditorState(JSON.stringify(document)), { tag: "history-merge" })
  return editor
}

const texts = (editor: LexicalEditor): string[] => editor.getEditorState().read(() => $getRoot().getChildren().map((n) => n.getTextContent()))

async function started(ctx: FakeContext, loc: FieldLocation = { field: "body" }): Promise<{ session: EditSession; element: HTMLElement }> {
  const element = document.createElement("div")
  document.body.append(element)
  const session = new EditSession({ ctx, element, loc, caret: new CaretRequest(ctx) })
  await act(async () => session.start())
  return { session, element }
}

describe("EditSession", () => {
  it("has detached the editor from the site's element by the time stop returns", async () => {
    const { session, element } = await started(fakeContext(live({ body: doc("Hello") })))
    const editor = headless(doc("Hello"))
    latest().onEditor(editor)
    editor.setRootElement(element)
    act(() => session.stop())
    expect(editor.getRootElement()).toBeNull()
  })

  it("loads Studio's document in the editing language, with the default language's text as the placeholder", async () => {
    const ctx = fakeContext(live({ body: { en: doc("Hello"), fr: doc("") } }, "fr", "en"))
    await started(ctx)
    expect(latest().placeholder).toBe("Hello")
    expect(latest().value).toBeUndefined()
    expect(latest().documentKey).toBe("1")
  })

  it("sends one field-input per frame with the latest document, and none for a document Studio sent", async () => {
    const ctx = fakeContext(live({ sections: [{ type: "text", data: { body: doc("a") } }] }))
    await started(ctx, { field: "sections", path: [{ field: "sections", index: 0 }], sub: "body" })
    latest().onChange(doc("ab"))
    latest().onChange(doc("abc"))
    expect(ctx.sent).toEqual([])
    frames.forEach((run) => run())
    expect(ctx.sent).toEqual([{ type: "supatype:field-input", v: 1, field: "sections", path: [{ field: "sections", index: 0 }], sub: "body", value: doc("abc") }])
  })

  it("sends at once when the text loses focus, and when the page is hidden", async () => {
    const ctx = fakeContext(live({ body: doc("a") }))
    const { element } = await started(ctx)
    latest().onChange(doc("x"))
    element.dispatchEvent(new FocusEvent("focusout"))
    expect(ctx.sent).toHaveLength(1)
    latest().onChange(doc("xy"))
    window.dispatchEvent(new Event("pagehide"))
    expect(ctx.sent).toHaveLength(2)
  })

  it("ignores Studio's echo of what it sent, and applies a change made elsewhere", async () => {
    const ctx = fakeContext(live({ body: doc("a") }))
    await started(ctx)
    const editor = headless(doc("a"))
    await act(async () => latest().onEditor(editor))
    latest().onChange(doc("ab"))
    frames.forEach((run) => run())
    const update = vi.fn()
    editor.registerUpdateListener(update)
    await act(async () => ctx.push(live({ body: doc("ab") })))
    expect(update).not.toHaveBeenCalled()
    await act(async () => ctx.push(live({ body: doc("changed in Studio") })))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(texts(editor)).toEqual(["changed in Studio"])
  })

  it("loads a fresh document when the editing language changes, and drops what was waiting to send", async () => {
    const ctx = fakeContext(live({ body: { en: doc("Hello"), fr: doc("Bonjour") } }, "en", "en"))
    await started(ctx)
    latest().onChange(doc("Hello!"))
    await act(async () => ctx.push(live({ body: { en: doc("Hello"), fr: doc("Bonjour") } }, "fr", "en")))
    expect(latest().documentKey).toBe("2")
    expect(latest().value).toEqual(doc("Bonjour"))
    expect(ctx.sent).toHaveLength(1)
  })

  it("asks Studio for its block picker at the node position, and selects a block by its node step", async () => {
    const ctx = fakeContext(live({ sections: [{ type: "text", data: { body: doc("a") } }] }))
    await started(ctx, { field: "sections", path: [{ field: "sections", index: 0 }], sub: "body" })
    latest().onInsertRequest(2, { x: 10, y: 20 })
    expect(ctx.sent[0]).toEqual({ type: "supatype:insert-at", v: 1, field: "sections", at: [{ field: "sections", index: 0 }, { field: "body", node: 2 }], x: 10, y: 20 })
  })

  it("cancels a link press in the text, and tears everything down on stop", async () => {
    const ctx = fakeContext(live({ body: doc("a") }))
    const { session, element } = await started(ctx)
    element.innerHTML = '<a href="https://example.com"><b>go</b></a>'
    const press = new MouseEvent("click", { bubbles: true, cancelable: true })
    element.querySelector("b")?.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    expect(element.hasAttribute("data-supatype-editing")).toBe(true)
    latest().onChange(doc("last"))
    await act(async () => session.stop())
    expect(ctx.sent).toHaveLength(1)
    expect(element.hasAttribute("data-supatype-editing")).toBe(false)
    expect(document.querySelector("supatype-richtext-chrome")).toBeNull()
    const count = rendered.length
    await act(async () => ctx.push(live({ body: doc("after") })))
    expect(rendered).toHaveLength(count)
  })
})

describe("nodePath", () => {
  it("ends in a node step for a top-level field, and after the block path for a sub-field", () => {
    expect(nodePath({ field: "body" }, 3)).toEqual([{ field: "body", node: 3 }])
    expect(nodePath({ field: "s", path: [{ field: "s", index: 1 }], sub: "text" }, 0)).toEqual([{ field: "s", index: 1 }, { field: "text", node: 0 }])
  })
})
