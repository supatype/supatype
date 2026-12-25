// @vitest-environment jsdom
import { act } from "react"
import { createEditor, type LexicalEditor } from "lexical"
import { EDITOR_NODES } from "@supatype/editor"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { BlockPath } from "@supatype/client/bindings"
import type { PageRichTextProps } from "../src/rich-text/PageRichText.js"
import { startRichText, type RichTextHandle } from "../src/rich-text/index.js"
import { doc, fakeContext, live, type FakeContext } from "./rich-text-fixtures.js"

const rendered: PageRichTextProps[] = []
vi.mock("../src/rich-text/PageRichText.js", () => ({
  PageRichText: (props: PageRichTextProps) => { rendered.push(props); return null },
}))

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

const PATH: BlockPath = [{ field: "body", index: 0 }]
let handle: RichTextHandle | null = null

afterEach(async () => {
  await act(async () => handle?.stop())
  handle = null
  rendered.length = 0
  vi.restoreAllMocks()
  document.body.innerHTML = ""
})

/** A block's rich text mount, as a site renders it: it answers the claim at once. */
function mount(): HTMLElement {
  document.body.innerHTML = '<div data-supatype-blocks="body"><div data-supatype-block="0"><div data-supatype-field="text" data-supatype-richtext></div></div></div>'
  const element = document.querySelector<HTMLElement>("[data-supatype-richtext]")
  if (element === null) throw new Error("no mount")
  element.addEventListener("supatype:richtext-claim", () => element.dispatchEvent(new CustomEvent("supatype:richtext-ready")))
  return element
}

const record = (data: Record<string, unknown>): FakeContext => fakeContext(live({ body: [{ type: "prose", data }] }))

/** Give the session its editor, holding what was rendered, with focus recorded. */
function ready(element: HTMLElement): LexicalEditor & { focus: ReturnType<typeof vi.fn> } {
  const editor = createEditor({ nodes: [...EDITOR_NODES], onError: (error) => { throw error } })
  const focus = vi.fn()
  editor.focus = focus
  element.tabIndex = 0
  const value = rendered.at(-1)?.value
  if (value !== undefined) editor.setEditorState(editor.parseEditorState(JSON.stringify(value)), { tag: "history-merge" })
  rendered.at(-1)?.onEditor(editor)
  return Object.assign(editor, { focus })
}

async function start(ctx: FakeContext, before: () => void): Promise<LexicalEditor & { focus: ReturnType<typeof vi.fn> }> {
  const element = mount()
  await act(async () => { handle = startRichText(ctx); before() })
  return ready(element)
}

describe("the caret in a block Studio selects", () => {
  const pageHasFocus = (has: boolean): void => { vi.spyOn(document, "hasFocus").mockReturnValue(has) }

  it("goes into its empty rich text once the editor is up", async () => {
    pageHasFocus(true)
    const ctx = record({})
    const editor = await start(ctx, () => ctx.select("body", PATH))
    expect(editor.focus).toHaveBeenCalledTimes(1)
  })

  it("goes there when the selection arrives after the editor, and only once", async () => {
    pageHasFocus(true)
    const ctx = record({})
    const editor = await start(ctx, () => undefined)
    expect(editor.focus).not.toHaveBeenCalled()
    ctx.select("body", PATH)
    expect(editor.focus).toHaveBeenCalledTimes(1)
    rendered.at(-1)?.onEditor(editor)
    expect(editor.focus).toHaveBeenCalledTimes(1)
  })

  it("is left alone for text already written, another block, or no selection", async () => {
    pageHasFocus(true)
    const written = record({ text: doc("Hello") })
    expect((await start(written, () => written.select("body", PATH))).focus).not.toHaveBeenCalled()
    await act(async () => handle?.stop())
    const other = record({})
    const editor = await start(other, () => { other.select("body", [{ field: "body", index: 1 }]); other.select("body", null) })
    expect(editor.focus).not.toHaveBeenCalled()
  })

  it("stays in Studio when the person is working there", async () => {
    pageHasFocus(false)
    const ctx = record({})
    expect((await start(ctx, () => ctx.select("body", PATH))).focus).not.toHaveBeenCalled()
  })
})
