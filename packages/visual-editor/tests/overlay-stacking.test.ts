// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createOverlay } from "../src/overlay.js"
import { el, renderPage } from "./helpers.js"

/**
 * The selected block's toolbar sits over its top edge, and so does the "+ Add block" button for the
 * same block when the pointer is on it. In a narrow block, such as a cell inside Columns, the button
 * is centred over the toolbar's Move buttons and took their clicks (kitchen sink live stack,
 * 2026-12-25). Painted last, the toolbar is on top: the chrome being worked with wins.
 */

afterEach(() => { document.body.replaceChildren() })

describe("the selected block's toolbar and the add buttons", () => {
  it("paints the toolbar above every add button", () => {
    renderPage()
    const block = el('section[data-supatype-block="1"]')
    const overlay = createOverlay({ move: vi.fn(), duplicate: vi.fn(), remove: vi.fn(), add: vi.fn(), dragStart: vi.fn() })
    overlay.render({ selected: block, hovered: block, hoveredText: null, focusedText: null, quiet: false, pointed: block })
    const chrome = [...(overlay.host.shadowRoot?.querySelectorAll('[role="toolbar"], .add') ?? [])]
    const bar = chrome.findIndex((node) => node.getAttribute("role") === "toolbar")
    const adds = chrome.filter((node) => node.classList.contains("add"))
    expect(adds.length).toBeGreaterThan(0)
    expect(bar).toBe(chrome.length - 1)
  })
})
