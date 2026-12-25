// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, isolateEachTest, mount, testClient, testField } from "./support.js"
import { NESTED_BODY, blocksOf, nestedValue, paneTexts } from "./support-nested-blocks.js"

/**
 * A block's own blocks field renders a nested blocks widget with its own block types, to the depth
 * limit of three. The admin config the engine emits carries `options.blockTypes` on each of them.
 */

isolateEachTest()

/** Types into a block's own inline input, as a person does. */
async function typeInto(box: HTMLInputElement, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  await act(() => { setter?.call(box, text); box.dispatchEvent(new Event("input", { bubbles: true })) })
}

async function render(over: { value?: unknown; onChange?: (v: unknown) => void; locale?: string; config?: typeof NESTED_BODY } = {}): Promise<HTMLElement> {
  const ui = (
    <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
      <BlocksWidget
        config={over.config ?? NESTED_BODY}
        value={over.value ?? nestedValue()}
        onChange={over.onChange ?? (() => {})}
        readOnly={false}
        currentLocale={over.locale ?? "en"}
        defaultLocale="en"
      />
    </AdminClientContext.Provider>
  )
  return (await mount(ui)).container
}

function frames(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-block-frame]"))
}

/** Selects the frame at `index` in document order, which puts a block before the blocks inside it. */
async function select(container: HTMLElement, index: number): Promise<HTMLElement> {
  const frame = frames(container)[index]
  if (frame === undefined) throw new Error(`no block ${index}`)
  await act(() => { frame.click() })
  return frame
}

const inputsLabelled = (container: HTMLElement, label: string): HTMLInputElement[] =>
  Array.from(container.querySelectorAll<HTMLInputElement>(`[aria-label="${label}"]`))

const addBlockButtons = (container: HTMLElement): HTMLButtonElement[] =>
  Array.from(container.querySelectorAll("button")).filter((b) => b.textContent?.includes("Add block"))

describe("nested BlocksWidget", () => {
  it("draws every level at once, each nested list inside the block that holds it", async () => {
    const container = await render()
    expect(frames(container)).toHaveLength(6)
    expect(inputsLabelled(container, "heading").map((i) => i.value)).toEqual(["Hi"])
    expect(inputsLabelled(container, "title").map((i) => i.value)).toEqual(["A"])
    expect(inputsLabelled(container, "text").map((i) => i.value)).toEqual(["one", "two"])
  })

  it("shows no depth on the top level, and the level on the toolbar of a nested block", async () => {
    const container = await render()
    await select(container, 0)
    expect(container.querySelector("[data-block-depth]")).toBeNull()
    await select(container, 2)
    expect(Array.from(container.querySelectorAll("[data-block-depth]")).map((b) => b.textContent)).toEqual(["Level 2"])
    const deeper = await render()
    await select(deeper, 4)
    expect(Array.from(deeper.querySelectorAll("[data-block-depth]")).map((b) => b.textContent)).toEqual(["Level 3"])
  })

  it("selects the innermost block only, not the blocks around it", async () => {
    const container = await render()
    await select(container, 4)
    expect(frames(container).map((f) => f.hasAttribute("data-selected"))).toEqual([false, false, false, false, true, false])
  })

  it("writes an edit at depth 3 back through the top field, leaving the rest as it was", async () => {
    const onChange = vi.fn()
    const container = await render({ onChange })
    const first = inputsLabelled(container, "text")[0]
    if (first === undefined) throw new Error("no note")
    await typeInto(first, "changed")
    const written: unknown = onChange.mock.calls.at(-1)?.[0]
    expect(paneTexts(written)).toEqual(["changed", "two"])
    expect(blocksOf(written)[0]).toEqual(nestedValue()[0])
  })

  it("offers every type in a depth 1 and depth 2 add menu", async () => {
    const container = await render()
    await select(container, 1)
    await act(() => { addBlockButtons(container)[0]?.click() })
    const dialog = document.querySelector('[data-ui="dialog"]')!
    expect(Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent).filter((t) => t !== "Cancel")).toEqual(["Card", "Tabs"])
  })

  it("offers every type of the list at depth 3 too: the engine refuses a deeper schema at push", async () => {
    const container = await render()
    await select(container, 4)
    await act(() => { addBlockButtons(container)[0]?.click() })
    const dialog = document.querySelector<HTMLElement>('[data-ui="dialog"]')!
    const offered = Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent).filter((t) => t !== "Cancel")
    expect(offered).toEqual(["Note", "Deep"])
    await act(() => { button(dialog, "Cancel").click() })
  })

  it("keeps a nested localised sub-field's fallback to the default language", async () => {
    const card = { name: "card", label: "Card", fields: [testField({ name: "title", localized: true })] }
    const columns = { name: "columns", label: "Columns", fields: [testField({ name: "cells", widget: "blocks", options: { blockTypes: [card] } })] }
    const config = testField({ name: "body", widget: "blocks", options: { blockTypes: [columns] } })
    const value = [{ type: "columns", data: { cells: [{ type: "card", data: { title: { en: "Hello" } } }] } }]
    const container = await render({ config, value, locale: "de" })
    expect(inputsLabelled(container, "title")[0]?.placeholder).toBe("Hello")
    await select(container, 1)
    expect(container.querySelector<HTMLInputElement>("#field-title")?.placeholder).toBe("Hello")
  })
})

describe("the appenders of a nested document", () => {
  const appenders = (container: HTMLElement, kind: "list" | "nested"): HTMLElement[] =>
    Array.from(container.querySelectorAll<HTMLElement>(`[data-block-appender="${kind}"] button`))

  it("draws the top list's appender as a quiet ghost row, not a boxed button", async () => {
    const container = await render()
    const [top] = appenders(container, "list")
    expect(top?.textContent?.trim()).toBe("Add block")
    expect(top?.className).toContain("text-muted-foreground")
    expect(top?.className).not.toContain("bg-secondary")
  })

  it("shows a nested list's appender only while its parent block is selected", async () => {
    const container = await render()
    expect(appenders(container, "nested")).toHaveLength(0)
    await select(container, 1)
    expect(appenders(container, "nested")).toHaveLength(1)
    await select(container, 0)
    expect(appenders(container, "nested")).toHaveLength(0)
  })

  it("shows a nested list's appender when the list is empty", async () => {
    const value = [{ type: "columns", data: { cells: [] } }]
    const container = await render({ value })
    expect(appenders(container, "nested")).toHaveLength(1)
  })
})
