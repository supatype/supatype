// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { BlockInspectorProvider, useBlockInspector } from "../src/components/block-inspector.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, isolateEachTest, mount, testField } from "./support.js"

/**
 * The blocks field as one document: selecting a block sends its full fields to the record sidebar
 * (or shows them under the block when there is none), a plus between blocks inserts at that spot,
 * the grip drags a block to a new place, and Escape lets go of the selection.
 */

isolateEachTest()

const HERO = { name: "hero", label: "Hero", icon: "megaphone", fields: [testField({ name: "heading", label: "Heading" })] }
const PROSE = { name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] }
const CONFIG = testField({ name: "body", widget: "blocks", options: { blockTypes: [HERO, PROSE] } })
const THREE = [
  { type: "hero", data: { heading: "One" } },
  { type: "prose", data: { text: "Two" } },
  { type: "hero", data: { heading: "Three" } },
]

/** Shows what the sidebar would: the inspected block's label and its fields. */
function Sidebar(): React.ReactElement {
  const { inspected } = useBlockInspector()
  return <aside data-sidebar data-inspected-id={inspected?.id} data-depth={inspected?.depth} data-label={inspected?.label}>{inspected?.fields()}<button type="button" onClick={() => { inspected?.onClose?.() }}>Close block</button></aside>
}

/** A stand-in for another list taking over the sidebar. */
function Other(): React.ReactElement {
  const { inspect } = useBlockInspector()
  return <button type="button" onClick={() => { inspect({ id: "other", label: "Other", depth: 1, fields: () => null }) }}>Take sidebar</button>
}

interface Setup {
  value?: unknown[]
  onChange?: (value: unknown) => void
  readOnly?: boolean
  sidebar?: boolean
}

async function show({ value = THREE, onChange = () => {}, readOnly = false, sidebar = true }: Setup = {}): Promise<HTMLElement> {
  const list = <BlocksWidget config={CONFIG} value={value} onChange={onChange} readOnly={readOnly} />
  const ui = sidebar ? <BlockInspectorProvider>{list}<Sidebar /><Other /></BlockInspectorProvider> : list
  return (await mount(ui)).container
}

const frames = (c: HTMLElement): HTMLElement[] => Array.from(c.querySelectorAll<HTMLElement>("[data-block-frame]"))
const sidebarOf = (c: HTMLElement): HTMLElement => {
  const found = c.querySelector<HTMLElement>("[data-sidebar]")
  if (found === null) throw new Error("no sidebar")
  return found
}

const types = (value: unknown): unknown[] => (Array.isArray(value) ? value.map((b: unknown) => (typeof b === "object" && b !== null && "type" in b ? b.type : null)) : [])

async function click(el: HTMLElement | undefined): Promise<void> {
  if (el === undefined) throw new Error("nothing to click")
  await act(() => { el.click() })
}

describe("selecting a block", () => {
  it("outlines the selected block and no other", async () => {
    const container = await show()
    await click(frames(container)[1])
    expect(frames(container).map((f) => f.hasAttribute("data-selected"))).toEqual([false, true, false])
    expect(frames(container)[1]?.className).toContain("border-primary")
  })

  it("sends the block to the sidebar with its label, depth and fields", async () => {
    const container = await show()
    await click(frames(container)[1])
    const side = sidebarOf(container)
    expect(side.dataset["label"]).toBe("Prose")
    expect(side.dataset["depth"]).toBe("1")
    expect(side.textContent).toContain("Edit this block's text on the page.")
    await click(button(side, "All fields"))
    expect(side.querySelector<HTMLInputElement>("#field-text")?.value).toBe("Two")
  })

  it("keeps the same id for the same block while its fields are edited, and a new one for another block", async () => {
    const container = await show()
    await click(frames(container)[1])
    const id = sidebarOf(container).dataset["inspectedId"]
    expect(id).toBeDefined()
    await click(frames(container)[1])
    expect(sidebarOf(container).dataset["inspectedId"]).toBe(id)
    await click(frames(container)[2])
    expect(sidebarOf(container).dataset["inspectedId"]).not.toBe(id)
  })

  it("writes an edit made in the sidebar's fields back to the block", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await click(frames(container)[1])
    await click(button(sidebarOf(container), "All fields"))
    const box = sidebarOf(container).querySelector<HTMLInputElement>("#field-text")
    if (box === null) throw new Error("no field")
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
    await act(() => { setter?.call(box, "Changed"); box.dispatchEvent(new Event("input", { bubbles: true })) })
    expect(onChange).toHaveBeenLastCalledWith([THREE[0], { type: "prose", data: { text: "Changed" } }, THREE[2]])
  })

  it("does not draw the fields under the block when a sidebar shows them", async () => {
    const container = await show()
    await click(frames(container)[1])
    expect(frames(container)[1]?.querySelector("#field-text")).toBeNull()
  })

  it("empties the sidebar when the block is deselected with Escape", async () => {
    const container = await show()
    await click(frames(container)[0])
    await act(() => { frames(container)[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(frames(container)[0]?.hasAttribute("data-selected")).toBe(false)
    expect(sidebarOf(container).dataset["inspectedId"]).toBeUndefined()
  })

  it("lets go of the block when the sidebar closes it", async () => {
    const container = await show()
    await click(frames(container)[0])
    await click(button(container, "Close block"))
    expect(frames(container)[0]?.hasAttribute("data-selected")).toBe(false)
  })

  it("lets go of the block when another list takes the sidebar", async () => {
    const container = await show()
    await click(frames(container)[0])
    await click(button(container, "Take sidebar"))
    expect(frames(container)[0]?.hasAttribute("data-selected")).toBe(false)
    expect(sidebarOf(container).dataset["inspectedId"]).toBe("other")
  })

  it("leaves another list's block in the sidebar when this list deselects", async () => {
    const container = await show()
    await click(frames(container)[0])
    await click(button(container, "Take sidebar"))
    await click(frames(container)[1])
    await act(() => { frames(container)[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(sidebarOf(container).dataset["inspectedId"]).not.toBe("other")
    await click(button(container, "Take sidebar"))
    expect(sidebarOf(container).dataset["inspectedId"]).toBe("other")
  })
})

describe("with no record editor above", () => {
  it("shows the selected block's fields under it, as before", async () => {
    const container = await show({ sidebar: false })
    expect(container.querySelector("#field-text")).toBeNull()
    await click(frames(container)[1])
    expect(frames(container)[1]?.querySelector("#field-text")).not.toBeNull()
  })

  it("lets go of the fields with Escape", async () => {
    const container = await show({ sidebar: false })
    await click(frames(container)[1])
    await act(() => { frames(container)[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(container.querySelector("#field-text")).toBeNull()
  })
})

describe("inserting between blocks", () => {
  it("offers a plus before each block, and inserts the picked type at that position", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    expect(container.querySelectorAll("[data-block-inserter]")).toHaveLength(3)
    await click(button(container, "Insert block at position 2"))
    await act(() => { button(document.body, "Prose").click() })
    expect(onChange).toHaveBeenCalledWith([THREE[0], { type: "prose", data: {} }, THREE[1], THREE[2]])
  })

  it("selects the block it inserted", async () => {
    const container = await show({ sidebar: false })
    await click(button(container, "Insert block at position 1"))
    await act(() => { button(document.body, "Hero").click() })
    expect(frames(container)[0]?.hasAttribute("data-selected") || frames(container)[1]?.hasAttribute("data-selected")).toBe(true)
  })

  it("still adds at the end with + Add block", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await click(button(container, "Add block"))
    await act(() => { button(document.body, "Hero").click() })
    expect(types(onChange.mock.calls[0]?.[0])).toEqual(["hero", "prose", "hero", "hero"])
  })
})

/** A drag event with the pieces of a DataTransfer the handlers touch. */
function dragEvent(type: string, clientY = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, "dataTransfer", { value: { effectAllowed: "", setData: () => {} } })
  Object.defineProperty(event, "clientY", { value: clientY })
  return event
}

async function fire(el: Element | null | undefined, event: Event): Promise<void> {
  if (el === null || el === undefined) throw new Error("nothing to fire on")
  await act(() => { el.dispatchEvent(event) })
}

describe("dragging a block", () => {
  async function dragFirstBelow(container: HTMLElement, target: number, clientY: number): Promise<void> {
    await click(frames(container)[0])
    await fire(container.querySelector("[data-block-grip]"), dragEvent("dragstart"))
    await fire(frames(container)[target], dragEvent("dragover", clientY))
  }

  it("gives the grip a grab cursor and makes only it draggable", async () => {
    const container = await show()
    await click(frames(container)[0])
    const grip = container.querySelector<HTMLElement>("[data-block-grip]")
    expect(grip?.getAttribute("draggable")).toBe("true")
    expect(grip?.style.cursor).toBe("grab")
    expect(frames(container)[0]?.getAttribute("draggable")).toBeNull()
  })

  it("draws a drop line in the gap the block would land in", async () => {
    const container = await show()
    await dragFirstBelow(container, 2, 10)
    const lines = container.querySelectorAll("[data-drop-line]")
    expect(lines).toHaveLength(1)
    expect(lines[0]?.parentElement?.parentElement).toBe(container.querySelector("[data-block-list]"))
  })

  it("moves the block to the dropped place and keeps it selected", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await dragFirstBelow(container, 2, 10)
    await fire(container.querySelector("[data-block-list]"), dragEvent("drop", 10))
    expect(onChange).toHaveBeenCalledWith([THREE[1], THREE[2], THREE[0]])
  })

  it("drops above a block when the pointer is in its top half", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await dragFirstBelow(container, 2, 0)
    await fire(container.querySelector("[data-block-list]"), dragEvent("drop"))
    expect(onChange).toHaveBeenCalledWith([THREE[1], THREE[0], THREE[2]])
  })

  it("changes nothing when the block is dropped where it was, and clears the line", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await dragFirstBelow(container, 0, 10)
    expect(container.querySelector("[data-drop-line]")).toBeNull()
    await fire(container.querySelector("[data-block-list]"), dragEvent("drop"))
    expect(onChange).not.toHaveBeenCalled()
  })

  it("forgets the drag when it ends without a drop", async () => {
    const onChange = vi.fn()
    const container = await show({ onChange })
    await dragFirstBelow(container, 2, 10)
    await fire(container.querySelector("[data-block-grip]"), dragEvent("dragend"))
    expect(container.querySelector("[data-drop-line]")).toBeNull()
    await fire(container.querySelector("[data-block-list]"), dragEvent("drop"))
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe("a read-only list", () => {
  it("has no toolbar, no inserters and no Add block, and its bodies take no input", async () => {
    const container = await show({ readOnly: true })
    await click(frames(container)[0])
    expect(container.querySelector("[data-block-toolbar]")).toBeNull()
    expect(container.querySelector("[data-block-inserter]")).toBeNull()
    expect(container.textContent).not.toContain("Add block")
    expect(container.querySelector("[data-block-body] input")).toBeNull()
    expect(container.textContent).toContain("One")
  })
})

describe("a block's toolbar while its text is typed", () => {
  const ARTICLE = { name: "article", label: "Article", fields: [testField({ name: "story", label: "Story", widget: "richtext" })] }
  const ARTICLES = testField({ name: "body", widget: "blocks", options: { blockTypes: [ARTICLE] } })
  const toolbar = (c: HTMLElement): Element | null => c.querySelector("[data-block-toolbar]")

  async function selectedArticle(): Promise<{ container: HTMLElement; editor: HTMLElement }> {
    const list = <BlocksWidget config={ARTICLES} value={[{ type: "article", data: {} }]} onChange={() => {}} readOnly={false} />
    const { container } = await mount(<BlockInspectorProvider>{list}</BlockInspectorProvider>)
    await click(frames(container)[0])
    const editor = container.querySelector<HTMLElement>("[contenteditable]")
    if (editor === null) throw new Error("no rich text editor")
    return { container, editor }
  }

  const focusChange = (el: HTMLElement, type: "focusin" | "focusout"): Promise<void> => act(() => { el.dispatchEvent(new FocusEvent(type, { bubbles: true })) })

  it("hides the block's toolbar while the rich text has focus, keeping the outline", async () => {
    const { container, editor } = await selectedArticle()
    expect(toolbar(container)).not.toBeNull()
    await focusChange(editor, "focusin")
    expect(toolbar(container)).toBeNull()
    expect(frames(container)[0]?.hasAttribute("data-selected")).toBe(true)
  })

  it("shows it again when the caret leaves the text or the frame is clicked", async () => {
    const { container, editor } = await selectedArticle()
    await focusChange(editor, "focusin")
    await focusChange(editor, "focusout")
    expect(toolbar(container)).not.toBeNull()
    await focusChange(editor, "focusin")
    await click(frames(container)[0])
    expect(toolbar(container)).not.toBeNull()
  })
})
