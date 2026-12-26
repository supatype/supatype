// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createOverlay } from "../src/overlay.js"
import { el, renderPage } from "./helpers.js"

/**
 * A press that blurs the text being typed in redraws the chrome before the button is let go, and a
 * button replaced in between never gets its click. So the press leaves focus alone, and the click
 * takes it.
 */

afterEach(() => { document.body.replaceChildren() })

describe("a press on the chrome while a text field has focus", () => {
  it("keeps the focus until the click, which takes it before acting", () => {
    renderPage()
    const block = el('section[data-supatype-block="1"]')
    block.innerHTML = `<h2 tabindex="0" data-supatype-field="heading">two</h2>`
    const field = block.querySelector("h2")
    let focusedAtMove: Element | null = field
    const move = vi.fn(() => { focusedAtMove = document.activeElement })
    const overlay = createOverlay({ move, duplicate: vi.fn(), remove: vi.fn(), add: vi.fn(), dragStart: vi.fn() })
    overlay.render({ selected: block, hovered: null, hoveredText: null, focusedText: field, quiet: false, pointed: null })
    field?.focus()
    const down = overlay.host.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Move down"]')

    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true })
    down?.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(field)

    down?.click()
    expect(move).toHaveBeenCalledOnce()
    expect(focusedAtMove).toBe(overlay.host)
  })
})
