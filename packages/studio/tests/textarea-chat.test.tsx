// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React, { useState } from "react"
import * as studio from "../src/index.js"
import { Swatch, Textarea } from "../src/components/ui.js"
import { act, elementOf, isolateEachTest, mount } from "./support.js"

/** The multi-line box a chat or a prompt is typed in, and the parts a host app builds beside it. */

isolateEachTest()

async function press(box: HTMLTextAreaElement, init: KeyboardEventInit): Promise<boolean> {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
  await act(() => { box.dispatchEvent(event) })
  return event.defaultPrevented
}

describe("a Textarea that sends", () => {
  it("sends on Enter and keeps the key out of the text", async () => {
    const onEnter = vi.fn()
    const { container } = await mount(<Textarea aria-label="Message" onEnter={onEnter} />)
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    expect(await press(box, { key: "Enter" })).toBe(true)
    expect(onEnter).toHaveBeenCalledTimes(1)
  })

  it("leaves Shift+Enter and an unfinished IME word to the box", async () => {
    const onEnter = vi.fn()
    const { container } = await mount(<Textarea aria-label="Message" onEnter={onEnter} />)
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    expect(await press(box, { key: "Enter", shiftKey: true })).toBe(false)
    expect(await press(box, { key: "Enter", isComposing: true })).toBe(false)
    expect(onEnter).not.toHaveBeenCalled()
  })

  it("leaves Enter alone without onEnter", async () => {
    const { container } = await mount(<Textarea aria-label="Notes" />)
    expect(await press(elementOf(container, "textarea", HTMLTextAreaElement), { key: "Enter" })).toBe(false)
  })
})

function Growing(): React.ReactElement {
  const [value, setValue] = useState("")
  return (
    <>
      <Textarea aria-label="Message" autoGrow value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" onClick={() => setValue("one\ntwo\nthree")}>fill</button>
    </>
  )
}

describe("a Textarea that grows", () => {
  it("takes its content's height as the value changes, up to a limit it scrolls past", async () => {
    const height = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      return 20 * this.value.split("\n").length
    })
    const { container } = await mount(<Growing />)
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    await act(() => { container.querySelector("button")?.click() })
    expect(box.style.height).toBe("60px")
    expect(box.className).toContain("max-h-48")
    height.mockRestore()
  })
})

describe("a Textarea whose width changes", () => {
  it("measures again, so a narrower box is made taller and a wider one shorter", async () => {
    let resized = (): void => undefined
    let width = 300
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resized = callback }
      observe(): void {}
      disconnect(): void {}
    })
    const spies = [
      vi.spyOn(HTMLTextAreaElement.prototype, "clientWidth", "get").mockImplementation(() => width),
      vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(() => 30_000 / width),
    ]
    const { container } = await mount(<Textarea aria-label="Message" autoGrow />)
    const box = elementOf(container, "textarea", HTMLTextAreaElement)
    expect(box.style.height).toBe("100px")
    width = 150
    await act(() => { resized() })
    expect(box.style.height).toBe("200px")
    for (const spy of spies) spy.mockRestore()
    vi.unstubAllGlobals()
  })
})

describe("Swatch", () => {
  it("shows a colour with its name and value", async () => {
    const { container } = await mount(<Swatch label="Primary" colour="#2f6f4e" />)
    expect(container.textContent).toBe("Primary#2f6f4e")
    expect(container.querySelector<HTMLElement>("[aria-hidden]")?.style.backgroundColor).toBe("rgb(47, 111, 78)")
  })

  it("draws nothing from a value that is not a plain colour", async () => {
    const { container } = await mount(<Swatch label="Accent" colour="url(https://evil.example/x.png)" />)
    expect(container.querySelector<HTMLElement>("[aria-hidden]")?.getAttribute("style")).toBeNull()
  })
})

describe("the package's primitives", () => {
  it("exports what a host app builds a chat from", () => {
    for (const name of ["Textarea", "Checkbox", "DisclosureButton", "Swatch"]) expect(Object.keys(studio)).toContain(name)
  })
})
