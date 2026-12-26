// @vitest-environment jsdom
import React, { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import type { FieldConfig } from "../src/config.js"
import { act, advance, button, isolateEachTest, mount, testField } from "./support.js"

/** In the document, a blocks field ends in a quiet line to type on rather than an "Add block" button. */

isolateEachTest()

const HERO = { name: "hero", label: "Hero", fields: [testField({ name: "heading", label: "Heading" })] }
const PROSE = { name: "prose", label: "Prose", fields: [testField({ name: "text", label: "Text", widget: "richtext" })] }
const WITH_TEXT = testField({ name: "body", widget: "blocks", options: { blockTypes: [HERO, PROSE] } })
const NO_TEXT = testField({ name: "body", widget: "blocks", options: { blockTypes: [HERO] } })

function Stateful({ config, onValue }: { config: FieldConfig; onValue: (value: unknown) => void }): React.ReactElement {
  const [value, setValue] = useState<unknown>([{ type: "hero", data: { heading: "One" } }])
  return <BlocksWidget config={config} value={value} variant="document" readOnly={false} onChange={(next) => { setValue(next); onValue(next) }} />
}

async function show(config: FieldConfig = WITH_TEXT, onValue: (value: unknown) => void = () => {}): Promise<HTMLElement> {
  return (await mount(<Stateful config={config} onValue={onValue} />)).container
}

const picker = (): Element | null => document.querySelector('[role="dialog"][aria-label="Add block"], [data-ui="dialog"][aria-label="Add block"]')

async function press(el: HTMLElement): Promise<void> {
  await act(() => { el.click() })
  await advance()
}

describe("the document's default block appender", () => {
  it("reads \"Type / to choose a block\" and has a + button", async () => {
    const container = await show()
    expect(button(container, "Add a text block").textContent).toBe("Type / to choose a block")
    expect(button(container, "Add block").textContent).toBe("")
  })

  it("adds the default text block at the end on click, and puts the caret in it", async () => {
    const onValue = vi.fn()
    const container = await show(WITH_TEXT, onValue)
    // jsdom does not move focus to a contenteditable, so what is asked to focus is what is checked.
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    await press(button(container, "Add a text block"))
    expect(onValue).toHaveBeenLastCalledWith([{ type: "hero", data: { heading: "One" } }, { type: "prose", data: {} }])
    expect(picker()).toBeNull()
    const added = container.querySelectorAll("[data-block-frame]")[1]
    expect(focus.mock.contexts).toContain(added?.querySelector("[contenteditable]"))
    focus.mockRestore()
  })

  it("opens the block picker when / is typed on the line", async () => {
    const onValue = vi.fn()
    const container = await show(WITH_TEXT, onValue)
    await act(() => { button(container, "Add a text block").dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })) })
    expect(picker()).not.toBeNull()
    expect(onValue).not.toHaveBeenCalled()
  })

  it("opens the block picker from the + button, and adds the picked type at the end", async () => {
    const onValue = vi.fn()
    const container = await show(WITH_TEXT, onValue)
    await press(button(container, "Add block"))
    expect(picker()).not.toBeNull()
    await press(button(document.body, "Hero"))
    expect(onValue).toHaveBeenLastCalledWith([{ type: "hero", data: { heading: "One" } }, { type: "hero", data: {} }])
  })

  it("opens the picker on click when the field allows no text block", async () => {
    const onValue = vi.fn()
    const container = await show(NO_TEXT, onValue)
    await press(button(container, "Choose a block"))
    expect(picker()).not.toBeNull()
    expect(onValue).not.toHaveBeenCalled()
  })
})
