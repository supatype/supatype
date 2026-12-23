// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlockPicker } from "../src/widgets/BlockPicker.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, findButton, isolateEachTest, mount, testClient, testField } from "./support.js"

/**
 * One picker chooses a block type: a dialog listing the field's types with icon and label. The
 * blocks widget's "Add block" and the canvas both open it, so there is no second list of types.
 */

isolateEachTest()

const BLOCK_TYPES = [
  { name: "hero", label: "Hero", icon: "megaphone", fields: [] },
  { name: "prose", label: "Prose", icon: "text", fields: [] },
  { name: "mystery", label: "Mystery", icon: "not-an-icon", fields: [] },
  { name: "plain", label: "Plain", fields: [] },
]

describe("BlockPicker", () => {
  it("lists every type with its label, and an icon where the type names one", async () => {
    const { container } = await mount(<BlockPicker blockTypes={BLOCK_TYPES} onPick={() => {}} onClose={() => {}} />)
    const dialog = container.querySelector('[data-ui="dialog"]')!
    expect(dialog.getAttribute("aria-label")).toBe("Add block")
    const rows = Array.from(dialog.querySelectorAll("button")).filter((b) => b.textContent !== "Cancel")
    expect(rows.map((b) => b.textContent)).toEqual(["Hero", "Prose", "MMystery", "Plain"])
    expect(rows.map((b) => b.querySelector("svg") !== null)).toEqual([true, true, false, false])
  })

  it("draws an icon the set lacks as its glyph or the label's first letter in a small square, never an empty box", async () => {
    const types = [
      { name: "callout", label: "Callout", icon: "!", fields: [] },
      { name: "quote", label: "Quote", icon: "\"", fields: [] },
      { name: "mystery", label: "Mystery", icon: "not-an-icon", fields: [] },
    ]
    const { container } = await mount(<BlockPicker blockTypes={types} onPick={() => {}} onClose={() => {}} />)
    const marks = Array.from(container.querySelectorAll("[data-block-icon-fallback]")).map((m) => m.textContent)
    expect(marks).toEqual(["!", "\"", "M"])
    expect(container.querySelector("svg")).toBeNull()
  })

  it("hands back the type picked, and Cancel closes without one", async () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    const { container } = await mount(<BlockPicker blockTypes={BLOCK_TYPES} onPick={onPick} onClose={onClose} />)
    await act(() => { button(container, "Prose").click() })
    expect(onPick).toHaveBeenCalledWith("prose")
    await act(() => { button(container, "Cancel").click() })
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe("Add block in the blocks widget", () => {
  async function widget(onChange: (value: unknown) => void): Promise<HTMLElement> {
    const config = testField({ name: "body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
    const ui = (
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <BlocksWidget config={config} value={[{ type: "hero", data: {} }]} onChange={onChange} readOnly={false} />
      </AdminClientContext.Provider>
    )
    return (await mount(ui)).container
  }

  it("opens the picker rather than an inline row of buttons", async () => {
    const container = await widget(() => {})
    expect(container.querySelector('[data-ui="dialog"]')).toBeNull()
    expect(findButton(container, "Prose")).toBeUndefined()
    await act(() => { button(container, "Add block").click() })
    expect(container.querySelector('[data-ui="dialog"]')).not.toBeNull()
    expect(container.textContent).not.toContain("Add block:")
  })

  it("adds the type picked at the end and closes the picker", async () => {
    const onChange = vi.fn()
    const container = await widget(onChange)
    await act(() => { button(container, "Add block").click() })
    await act(() => { button(container, "Prose").click() })
    expect(onChange).toHaveBeenCalledWith([{ type: "hero", data: {} }, { type: "prose", data: {} }])
    expect(container.querySelector('[data-ui="dialog"]')).toBeNull()
  })

  it("adds nothing when the picker is cancelled", async () => {
    const onChange = vi.fn()
    const container = await widget(onChange)
    await act(() => { button(container, "Add block").click() })
    await act(() => { button(container, "Cancel").click() })
    expect(onChange).not.toHaveBeenCalled()
    expect(container.querySelector('[data-ui="dialog"]')).toBeNull()
  })
})
