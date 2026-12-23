// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, isolateEachTest, mount, testClient, testField, typeIntoField } from "./support.js"
import { NESTED_BODY, nestedValue } from "./support-nested-blocks.js"

/**
 * A block's own blocks field renders a nested blocks widget with its own block types, to the depth
 * limit of three. The admin config the engine emits carries `options.blockTypes` on each of them.
 */

isolateEachTest()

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

function toggles(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('[data-ui="disclosure-button"]'))
}

async function open(container: HTMLElement, label: string): Promise<void> {
  const toggle = toggles(container).find((t) => t.textContent?.startsWith(label) === true && t.getAttribute("aria-expanded") === "false")
  if (toggle === undefined) throw new Error(`no closed block ${label}`)
  await act(() => { toggle.click() })
}

const levelBadges = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll("[data-block-depth]")).map((b) => b.textContent ?? "")

describe("nested BlocksWidget", () => {
  it("shows no depth on the top level, and the level on each nested card", async () => {
    const container = await render()
    expect(levelBadges(container)).toEqual([])
    await open(container, "Columns")
    expect(levelBadges(container)).toEqual(["Level 2", "Level 2"])
    await open(container, "Tabs")
    expect(levelBadges(container)).toEqual(["Level 2", "Level 2", "Level 3", "Level 3"])
  })

  it("renders the nested list with its own block types", async () => {
    const container = await render()
    await open(container, "Columns")
    const names = Array.from(container.querySelectorAll("[data-block-type]")).map((n) => n.textContent)
    expect(names).toEqual(["Hero", "Columns", "Card", "Tabs"])
  })

  it("writes an edit at depth 3 back through the top field, leaving the rest as it was", async () => {
    const onChange = vi.fn()
    const container = await render({ onChange })
    await open(container, "Columns")
    await open(container, "Tabs")
    const notes = toggles(container).filter((t) => t.textContent?.startsWith("Note"))
    await act(() => { notes[0]!.click() })
    await typeIntoField(container, "text", "changed")
    const written = onChange.mock.calls.at(-1)?.[0] as ReturnType<typeof nestedValue>
    const panes = ((written[1]!.data["cells"] as ReturnType<typeof nestedValue>)[1]!.data["panes"]) as Array<{ data: { text: string } }>
    expect(panes.map((p) => p.data.text)).toEqual(["changed", "two"])
    expect(written[0]).toEqual(nestedValue()[0])
  })

  it("offers every type in a depth 1 and depth 2 add menu", async () => {
    const container = await render()
    await open(container, "Columns")
    const adds = Array.from(container.querySelectorAll("button")).filter((b) => b.textContent?.includes("Add block"))
    await act(() => { adds[0]!.click() })
    const dialog = document.querySelector('[data-ui="dialog"]')!
    expect(Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent).filter((t) => t !== "Cancel")).toEqual(["Card", "Tabs"])
  })

  it("offers every type of the list at depth 3 too: the engine refuses a deeper schema at push", async () => {
    const container = await render()
    await open(container, "Columns")
    await open(container, "Tabs")
    const adds = Array.from(container.querySelectorAll("button")).filter((b) => b.textContent?.includes("Add block"))
    await act(() => { adds[0]!.click() })
    const dialog = document.querySelector('[data-ui="dialog"]')!
    const offered = Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent).filter((t) => t !== "Cancel")
    expect(offered).toEqual(["Note", "Deep"])
    await act(() => { button(dialog as HTMLElement, "Cancel").click() })
  })

  it("keeps a nested localised sub-field's fallback to the default language", async () => {
    const card = { name: "card", label: "Card", fields: [testField({ name: "title", localized: true })] }
    const columns = { name: "columns", label: "Columns", fields: [testField({ name: "cells", widget: "blocks", options: { blockTypes: [card] } })] }
    const config = testField({ name: "body", widget: "blocks", options: { blockTypes: [columns] } })
    const value = [{ type: "columns", data: { cells: [{ type: "card", data: { title: { en: "Hello" } } }] } }]
    const container = await render({ config, value, locale: "de" })
    await open(container, "Columns")
    await open(container, "Card")
    expect(container.querySelector<HTMLInputElement>("#field-title")?.placeholder).toBe("Hello")
  })
})
