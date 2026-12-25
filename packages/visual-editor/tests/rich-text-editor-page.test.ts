// @vitest-environment jsdom
// The real editor over a site's element: no stand-in for PageRichText.
import { act } from "react"
import { $createParagraphNode, $createTextNode, $getRoot, type LexicalEditor } from "lexical"
import { afterEach, describe, expect, it } from "vitest"
import { CaretRequest } from "../src/rich-text/caret.js"
import { EditSession } from "../src/rich-text/edit-session.js"
import { doc, fakeContext, live, type FakeContext } from "./rich-text-fixtures.js"

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
}

const isEditor = (value: unknown): value is LexicalEditor => typeof value === "object" && value !== null && "update" in value

const sessions: EditSession[] = []
afterEach(async () => {
  await act(async () => sessions.splice(0).forEach((session) => session.stop()))
  document.body.innerHTML = ""
})

async function started(ctx: FakeContext): Promise<{ element: HTMLElement; editor: LexicalEditor }> {
  const element = document.createElement("div")
  document.body.append(element)
  const session = new EditSession({ ctx, element, loc: { field: "body" }, caret: new CaretRequest(ctx) })
  sessions.push(session)
  await act(async () => session.start())
  await settle()
  const editor: unknown = Reflect.get(element, "__lexicalEditor")
  if (!isEditor(editor)) throw new Error("the editor did not mount on the site's element")
  return { element, editor }
}

describe("the editor on a site's element", () => {
  it("renders Studio's document into the element itself and keeps its chrome in the shadow root", async () => {
    const { element } = await started(fakeContext(live({ body: doc("Hello page") })))
    expect(element.getAttribute("contenteditable")).toBe("true")
    expect(element.textContent).toBe("Hello page")
    expect(document.querySelectorAll("[contenteditable=true]")).toHaveLength(1)
  })

  it("sends what is typed, as a field-input", async () => {
    const ctx = fakeContext(live({ body: doc("a") }))
    const { element, editor } = await started(ctx)
    await act(async () => editor.update(() => { $getRoot().clear().append($createParagraphNode().append($createTextNode("typed"))) }, { discrete: true }))
    element.dispatchEvent(new FocusEvent("focusout"))
    expect(JSON.stringify(ctx.sent)).toContain('"text":"typed"')
  })

  it("shows the default language's text in an empty translation until something is typed", async () => {
    const ctx = fakeContext(live({ body: { en: doc("Hello"), fr: doc("") } }, "fr", "en"))
    const { element, editor } = await started(ctx)
    expect(element.hasAttribute("data-supatype-empty")).toBe(true)
    expect(element.style.getPropertyValue("--supatype-placeholder")).toBe('"Hello"')
    await act(async () => editor.update(() => { $getRoot().clear().append($createParagraphNode().append($createTextNode("Salut"))) }, { discrete: true }))
    expect(element.hasAttribute("data-supatype-empty")).toBe(false)
  })
})
