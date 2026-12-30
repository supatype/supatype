// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import React from "react"
import * as studio from "../src/index.js"
import { act, elementOf, isolateEachTest, mount } from "./support.js"

/** The "..." button whose panel may hold fields, which a host app uses for rarely changed settings. */

isolateEachTest()

const panel = (): Element | null => document.querySelector('[role="dialog"][aria-label="More options"]')

async function opened(): Promise<HTMLButtonElement> {
  const { container } = await mount(<studio.MorePopover label="More options"><input aria-label="Limit" /></studio.MorePopover>)
  const button = elementOf(container, 'button[aria-label="More options"]', HTMLButtonElement)
  expect(panel()).toBeNull()
  await act(() => { button.click() })
  expect(button.getAttribute("aria-expanded")).toBe("true")
  return button
}

describe("MorePopover", () => {
  it("shows its fields on a press, and stays open while they are used", async () => {
    await opened()
    const field = elementOf(document.body, 'input[aria-label="Limit"]', HTMLInputElement)
    await act(() => {
      field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))
      field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    })
    expect(panel()).not.toBeNull()
  })

  it("can stand as tall as a field beside it", async () => {
    const { container } = await mount(<studio.MorePopover label="More options" size="icon-md">x</studio.MorePopover>)
    expect(elementOf(container, "button", HTMLButtonElement).className).toContain("h-[2.375rem]")
  })

  it("opens above a button low in the window, and below any other", async () => {
    const button = await opened()
    expect(panel()?.className).toContain("top-full")
    await act(() => { button.click() })
    elementOf(document.body, "div:has(> button)", HTMLDivElement).getBoundingClientRect = () => new DOMRect(0, window.innerHeight - 40, 28, 28)
    await act(() => { button.click() })
    expect(panel()?.className).toContain("bottom-full")
    expect(panel()?.className).not.toContain("top-full")
  })

  it("can be opened from elsewhere", async () => {
    function Host(): React.ReactElement {
      const [open, setOpen] = React.useState(false)
      return <><button id="elsewhere" type="button" onClick={() => { setOpen(true) }} /><studio.MorePopover label="More options" shown={{ open, setOpen }}>x</studio.MorePopover></>
    }
    await mount(<Host />)
    expect(panel()).toBeNull()
    await act(() => { elementOf(document.body, "#elsewhere", HTMLButtonElement).click() })
    expect(panel()).not.toBeNull()
    await act(() => { panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(panel()).toBeNull()
  })

  it("closes on Escape, on a press outside and on a second press", async () => {
    const button = await opened()
    await act(() => { panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(panel()).toBeNull()
    await act(() => { button.click() })
    await act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    })
    expect(panel()).toBeNull()
    await act(() => { button.click() })
    await act(() => { button.click() })
    expect(panel()).toBeNull()
  })
})
