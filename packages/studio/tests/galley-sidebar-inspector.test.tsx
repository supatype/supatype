// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GalleySidebar } from "../src/components/GalleySidebar.js"
import { useBlockInspector, type InspectedBlock } from "../src/components/block-inspector.js"
import { InspectorScope } from "../src/components/InspectorScope.js"
import { EMPTY_FORM, ENGLISH } from "./support-galley.js"
import { LocaleContext } from "../src/hooks/useLocale.js"

/**
 * The record sidebar's two tabs, as Gutenberg's Post and Block: Record is the record's own side,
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
  window.localStorage.clear()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root?.render(<Sidebar resetKey={resetKey} />) })
}

function Sidebar({ resetKey }: { resetKey: string }): React.ReactElement {
  return (
    <InspectorScope resetKey={resetKey}>
      <Asker />
      <LocaleContext.Provider value={ENGLISH}>
        <GalleySidebar
          model="Post"
          form={EMPTY_FORM}
          fields={{ beside: [], column: [] }}
          previewAction={<input id="record-input" />}
          metaFields={[]}
          publishing={null}
          canCopy={false}
        />
      </LocaleContext.Provider>
    </InspectorScope>
  )
}

const inspect = (b: InspectedBlock | null): void => { act(() => { ask(b) }) }
const tab = (name: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[role="tab"][data-tab="${name}"]`)!
const has = (selector: string): boolean => container.querySelector(selector) !== null
/** Whether the Record tab's content is what shows: it stays mounted, hidden, while the Block tab is up. */
const recordShown = (): boolean => has("#record-input") && container.querySelector("#record-input")?.closest("aside > .hidden") === null

describe("the sidebar's Record and Block tabs", () => {
  it("shows the record content, and no block's, while nothing is inspected", () => {
    mount()
    expect(tab("record").getAttribute("aria-selected")).toBe("true")
    expect(recordShown()).toBe(true)
    act(() => { tab("block").click() })
    expect(container.textContent).toContain("Select a block to see its settings.")
  })

  it("switches to the Block tab when a block is inspected, and back when it is cleared", () => {
    mount()
    inspect(block())
    expect(tab("block").getAttribute("aria-selected")).toBe("true")
    expect(has("#block-input")).toBe(true)
    expect(recordShown()).toBe(false)
    inspect(null)
    expect(tab("record").getAttribute("aria-selected")).toBe("true")
    expect(has("#block-input")).toBe(false)
    expect(recordShown()).toBe(true)
  })

  it("lets the writer look at the Record tab while a block stays inspected", () => {
    mount()
    inspect(block())
    act(() => tab("record").click())
    expect(recordShown()).toBe(true)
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
    const head = container.querySelector<HTMLButtonElement>('[data-sidebar-section="Preview and sharing"] [data-ui="disclosure-button"]')
    if (head === null) throw new Error("no Preview and sharing section")
    const body = (): boolean => container.querySelector("#record-input")?.closest(".hidden") === null
    expect(head.getAttribute("aria-expanded")).toBe("false")
    expect(body()).toBe(false)
    act(() => head.click())
    expect(head.getAttribute("aria-expanded")).toBe("true")
    expect(body()).toBe(true)
  })

  it("closes through onClose, then clears the inspector", () => {
    const onClose = vi.fn()
    mount()
    inspect(block({ onClose }))
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Close block settings"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(has("#block-input")).toBe(false)
  })

  it("empties the inspector when the scope's key changes", () => {
    mount("r1")
    inspect(block())
    act(() => { root?.render(<Sidebar resetKey="r2" />) })
    expect(has("#block-input")).toBe(false)
    expect(tab("record").getAttribute("aria-selected")).toBe("true")
  })
})
