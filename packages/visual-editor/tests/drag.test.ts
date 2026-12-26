// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockPathOf, editMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge } from "../src/bridge.js"
import { STUDIO, chromeButton, deliver, el, frameThisPage, hover, overlayRoot, renderPage, sent, unframeThisPage, type Framed } from "./helpers.js"

let framed: Framed
let bridge: Bridge

/** Give `selector` a box, since jsdom lays nothing out. */
function place(selector: string, left: number, top: number, width: number, height: number): void {
  el(selector).getBoundingClientRect = () => new DOMRect(left, top, width, height)
}

/** Three sections stacked down the page, 80 high with a 20 gap, and a row of two items inside the first. */
function layOut(): void {
  place("main", 0, 0, 500, 280)
  place('section[data-supatype-block="0"]', 0, 0, 500, 80)
  place('section[data-supatype-block="1"]', 0, 100, 500, 80)
  place('section[data-supatype-block="2"]', 0, 200, 500, 80)
  place("ul", 10, 10, 300, 30)
  place("li[data-supatype-block='0']", 10, 10, 100, 30)
  place("li[data-supatype-block='1']", 160, 10, 100, 30)
}

function pointer(type: string, target: EventTarget, x: number, y: number): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, button: 0, clientX: x, clientY: y }))
}

/** Press the handle of the block at `selector`, at the page's top left. */
function press(selector: string): void {
  hover(el(selector))
  pointer("pointerdown", chromeButton("Drag to reorder"), 5, 5)
}

const moveTo = (x: number, y: number): void => pointer("pointermove", document, x, y)
const release = (x: number, y: number): void => pointer("pointerup", document, x, y)
const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))
const drawn = (selector: string): Element | null => overlayRoot()?.querySelector(selector) ?? null

beforeEach(() => {
  document.body.innerHTML = ""
  framed = frameThisPage()
  renderPage()
  layOut()
  bridge = createBridge({ studioOrigin: STUDIO })
  deliver(editMessage(true), framed.studio)
  framed.posted.mockClear()
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  vi.restoreAllMocks()
})

describe("dragging a block by its handle", () => {
  it("moves the first block to the end when it is let go past the middle of the last", () => {
    press('section[data-supatype-block="0"]')
    moveTo(250, 260)
    release(250, 260)
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: blockPathOf("sections", 0), to: blockPathOf("sections", 2) }])
  })

  it("moves the last block to the top when it is let go above the middle of the first", () => {
    press('section[data-supatype-block="2"]')
    moveTo(250, 30)
    release(250, 30)
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: blockPathOf("sections", 2), to: blockPathOf("sections", 0) }])
  })

  it("shows the block's name at the pointer and a line in the gap it would drop into", async () => {
    press('section[data-supatype-block="0"]')
    moveTo(250, 160)
    await nextFrame()
    expect(drawn(".ghost")?.textContent).toBe("Hero")
    expect(drawn(".line")).toMatchObject({ style: { top: "188px", height: "4px", width: "500px" } })
    expect(drawn(".source")).not.toBeNull()
    release(250, 160)
    expect(drawn(".ghost")).toBeNull()
  })

  it("draws no line, and moves nothing, where the block would land where it started", async () => {
    press('section[data-supatype-block="1"]')
    moveTo(250, 120)
    await nextFrame()
    expect(drawn(".ghost")).not.toBeNull()
    expect(drawn(".line")).toBeNull()
    release(250, 120)
    expect(sent(framed.posted)).toEqual([])
  })

  it("follows the pointer across a row of blocks laid side by side", () => {
    press("li[data-supatype-block='0']")
    moveTo(240, 20)
    release(240, 20)
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: blockPathOf("sections", 0, { field: "items", index: 0 }), to: blockPathOf("sections", 0, { field: "items", index: 1 }) }])
  })

  it("moves nothing when the pointer is let go outside the block's own container", () => {
    press("li[data-supatype-block='0']")
    moveTo(240, 260)
    release(240, 260)
    expect(sent(framed.posted)).toEqual([])
  })

  it("moves nothing for a press on the handle that never travels", () => {
    press('section[data-supatype-block="2"]')
    release(5, 5)
    expect(sent(framed.posted)).toEqual([])
  })

  it("is cancelled by Escape", async () => {
    press('section[data-supatype-block="0"]')
    moveTo(250, 260)
    await nextFrame()
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    release(250, 260)
    expect(sent(framed.posted)).toEqual([])
    expect(drawn(".ghost")).toBeNull()
  })

  it("keeps the pressed handle on the page while the pointer passes over other blocks", () => {
    press('section[data-supatype-block="0"]')
    const handle = chromeButton("Drag to reorder")
    hover(el('section[data-supatype-block="2"]'))
    expect(handle.isConnected).toBe(true)
    release(5, 5)
    hover(el('section[data-supatype-block="2"]'))
    expect(handle.isConnected).toBe(false)
  })
})
