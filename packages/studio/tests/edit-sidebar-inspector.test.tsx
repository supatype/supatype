// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { EditFormSidebar } from "../src/components/EditFormSidebar.js"
import { useBlockInspector, type InspectedBlock } from "../src/components/block-inspector.js"
import { InspectorScope } from "../src/components/InspectorScope.js"

/**
 * The record sidebar's two tabs, as Gutenberg's Post and Block: Record is the sidebar as it was,
 * Block holds the settings of the block some other part of the editor asked to inspect.
 */

let root: Root | null = null
let container: HTMLElement
let ask: (block: InspectedBlock | null) => void = () => undefined

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

/** Hands the inspector's `inspect` to the test, standing in for a block list or the canvas. */
function Asker(): null {
  ask = useBlockInspector().inspect
  return null
}

function block(overrides: Partial<InspectedBlock> = {}): InspectedBlock {
  return { id: "b1", label: "Hero", depth: 1, fields: () => <input id="block-input" />, ...overrides }
}

function mount(resetKey = "r1"): void {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root?.render(<Sidebar resetKey={resetKey} />) })
}

function Sidebar({ resetKey }: { resetKey: string }): React.ReactElement {
  return (
    <InspectorScope resetKey={resetKey}>
      <Asker />
      <EditFormSidebar
        previewAction={<input id="record-input" />}
        metaFields={[]}
        values={{}}
        onChange={() => undefined}
        keyColumns={["id"]}
        currentLocale="en"
        defaultLocale="en"
        recordSyncKey="r1"
        saving={false}
        onDuplicate={() => undefined}
        onDelete={() => undefined}
      />
    </InspectorScope>
  )
}

const inspect = (b: InspectedBlock | null): void => { act(() => { ask(b) }) }
const tab = (name: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[role="tab"][data-tab="${name}"]`)!
const has = (selector: string): boolean => container.querySelector(selector) !== null

describe("the sidebar's Record and Block tabs", () => {
  it("shows no tabs and the record content while nothing is inspected", () => {
    mount()
    expect(has('[role="tablist"]')).toBe(false)
    expect(has("#record-input")).toBe(true)
  })

  it("switches to the Block tab when a block is inspected, and back when it is cleared", () => {
    mount()
    inspect(block())
    expect(tab("block").getAttribute("aria-selected")).toBe("true")
    expect(has("#block-input")).toBe(true)
    expect(has("#record-input")).toBe(false)
    inspect(null)
    expect(has('[role="tablist"]')).toBe(false)
    expect(has("#record-input")).toBe(true)
  })

  it("offers Duplicate and Delete only on the Record tab, so they never read as acting on the block", () => {
    mount()
    expect(container.textContent).toContain("Delete")
    inspect(block())
    expect(container.textContent).not.toContain("Duplicate")
    expect(container.textContent).not.toContain("Delete")
    act(() => { tab("record").click() })
    expect(container.textContent).toContain("Duplicate")
    expect(container.textContent).toContain("Delete")
  })

  it("lets the writer look at the Record tab while a block stays inspected", () => {
    mount()
    inspect(block())
    act(() => tab("record").click())
    expect(has("#record-input")).toBe(true)
    expect(has("#block-input")).toBe(false)
    act(() => tab("block").click())
    expect(has("#block-input")).toBe(true)
  })

  it("returns to the Block tab when another block is inspected", () => {
    mount()
    inspect(block())
    act(() => tab("record").click())
    inspect(block({ id: "b2", label: "Prose" }))
    expect(container.querySelector("h3")?.textContent).toBe("Prose")
  })

  it("heads the Block tab with the label, and the level only below the top", () => {
    mount()
    inspect(block())
    expect(has("[data-block-depth]")).toBe(false)
    inspect(block({ id: "b2", depth: 2 }))
    expect(container.querySelector("[data-block-depth]")?.textContent).toBe("Level 2")
  })

  it("says what the block is for under its name, when its type has a description", () => {
    mount()
    inspect(block())
    expect(has("[data-block-description]")).toBe(false)
    inspect(block({ id: "b2", description: "A big opening banner." }))
    expect(container.querySelector("[data-block-description]")?.textContent).toBe("A big opening banner.")
  })

  it("groups the Record tab into sections that open and close in place", () => {
    mount()
    const head = container.querySelector<HTMLButtonElement>('[data-sidebar-section="Preview links"] [data-ui="disclosure-button"]')
    if (head === null) throw new Error("no Preview links section")
    expect(head.getAttribute("aria-expanded")).toBe("true")
    expect(has("#record-input")).toBe(true)
    act(() => head.click())
    expect(head.getAttribute("aria-expanded")).toBe("false")
    expect(has("#record-input")).toBe(false)
  })

  it("closes through onClose, then clears the inspector", () => {
    const onClose = vi.fn()
    mount()
    inspect(block({ onClose }))
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Close block settings"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(has('[role="tablist"]')).toBe(false)
  })

  it("empties the inspector when the scope's key changes", () => {
    mount("r1")
    inspect(block())
    act(() => { root?.render(<Sidebar resetKey="r2" />) })
    expect(has('[role="tablist"]')).toBe(false)
  })
})
