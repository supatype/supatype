// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { editMessage, insertAtMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge } from "../src/bridge.js"
import { planOverlay, type OverlayView } from "../src/overlay-plan.js"
import { STUDIO, chromeButton, deliver, el, frameThisPage, overlayRoot, renderPage, sent, unframeThisPage, type Framed } from "./helpers.js"

/** After the last block of each marked list: the line a new block is written from. */

const NOTHING: OverlayView = { selected: null, hovered: null, hoveredText: null, focusedText: null, quiet: false, pointed: null }

/** jsdom lays nothing out, so each element is given its box. */
function place(selector: string, left: number, top: number, width: number, height: number): void {
  vi.spyOn(el(selector), "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, width, height))
}

/** A list of two blocks from y 100 to 300, with the next text of the page at `next`. */
function renderList(next = 360): void {
  document.body.innerHTML = `<main data-supatype-blocks="body"><p data-supatype-block="0">one</p><p data-supatype-block="1">two</p></main><footer>after</footer>`
  place("main", 20, 100, 600, 200)
  place("p:first-child", 20, 100, 600, 100)
  place("p:last-child", 20, 200, 600, 100)
  place("footer", 20, next, 600, 40)
}

const END = [{ field: "body", index: 2 }]
const overEnd = { ...NOTHING, pointer: { x: 100, y: 310 } }

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("the end of a block list", () => {
  it("is drawn under the last block while the pointer is at the list's end", () => {
    renderList()
    expect(planOverlay(overEnd).ends).toEqual([{ left: 20, top: 300, width: 600, height: 32, compact: false, field: "body", at: END }])
  })

  it("is not drawn while the pointer is elsewhere", () => {
    renderList()
    expect(planOverlay({ ...NOTHING, pointer: { x: 100, y: 150 } }).ends).toEqual([])
    expect(planOverlay(NOTHING).ends).toEqual([])
  })

  it("takes the place of the last block's Add block button below", () => {
    renderList()
    const plan = planOverlay({ ...overEnd, pointed: el("p:last-child") })
    expect(plan.adds.map((add) => add.after)).toEqual([false])
  })

  it("is only as tall as the room before the page's next content", () => {
    renderList(324)
    expect(planOverlay(overEnd).ends[0]).toMatchObject({ height: 24, compact: false })
  })

  it("is only the plus, in the margin, where there is no room for the line", () => {
    renderList(304)
    expect(planOverlay(overEnd).ends[0]).toMatchObject({ compact: true, left: 624, top: 276, width: 24, height: 24 })
  })

  it("is always drawn for an empty list, at its own box", () => {
    document.body.innerHTML = `<main data-supatype-blocks="body"></main>`
    place("main", 20, 100, 600, 0)
    expect(planOverlay(NOTHING).ends).toEqual([expect.objectContaining({ top: 100, at: [{ field: "body", index: 0 }] })])
  })

  it("is drawn for the innermost list when two end at the same place", () => {
    renderPage()
    for (const list of ["main", "ul"]) place(list, 20, 100, 600, 200)
    for (const block of ["main > section:last-child", "ul > li:last-child"]) place(block, 20, 200, 600, 100)
    const ends = planOverlay({ ...NOTHING, pointer: { x: 100, y: 305 } }).ends
    expect(ends).toHaveLength(1)
    expect(ends[0]?.at).toEqual([{ field: "sections", index: 0 }, { field: "items", index: 2 }])
  })
})

describe("what the end line sends", () => {
  let framed: Framed
  let bridge: Bridge

  beforeEach(() => {
    framed = frameThisPage()
    renderList()
    bridge = createBridge({ studioOrigin: STUDIO })
    deliver(editMessage(true), framed.studio)
    document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 310 }))
  })

  afterEach(() => {
    bridge.destroy()
    unframeThisPage()
  })

  const line = (): HTMLButtonElement => chromeButton("Type / to choose a block")

  it("asks for the default block on a click, with where the line is", async () => {
    await vi.waitFor(() => { line() })
    line().click()
    expect(sent(framed.posted).at(-1)).toEqual(insertAtMessage("body", END, 20, 332, { default: true }))
  })

  it("asks for a choice on the plus and on / typed on the line", async () => {
    await vi.waitFor(() => { line() })
    const choose = insertAtMessage("body", END, 20, 332, { default: false })
    chromeButton("Add block here").click()
    expect(sent(framed.posted).at(-1)).toEqual(choose)
    framed.posted.mockClear()
    const slash = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })
    line().dispatchEvent(slash)
    expect(slash.defaultPrevented).toBe(true)
    expect(sent(framed.posted)).toEqual([choose])
  })

  it("stays while the pointer is on it, and goes when the pointer leaves the page", async () => {
    await vi.waitFor(() => { line() })
    overlayRoot()?.host.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 0 }))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(line().isConnected).toBe(true)
    document.body.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: null }))
    await vi.waitFor(() => { expect(overlayRoot()?.querySelector(".end-line")).toBeNull() })
  })
})
