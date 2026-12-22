// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { editMessage, livePreviewMessage, localeMessage, selectMessage } from "@supatype/client/bindings"
import { createBridge, LIVE_EVENT, type Bridge } from "../src/bridge.js"
import {
  STUDIO,
  chromeButton,
  click,
  deliver,
  el,
  frameThisPage,
  hover,
  overlayRoot,
  renderPage,
  sent,
  unframeThisPage,
  type Framed,
} from "./helpers.js"

/** A custom event's detail, as the unknown it is to a listener. */
function detailOf(event: CustomEvent): unknown {
  const detail: unknown = event.detail
  return detail
}

let framed: Framed
let bridge: Bridge

function start(options: Parameters<typeof createBridge>[0] = { studioOrigin: STUDIO }): void {
  bridge = createBridge(options)
}

beforeEach(() => {
  document.body.innerHTML = ""
  framed = frameThisPage()
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  vi.restoreAllMocks()
})

describe("when the page is not framed", () => {
  it("does nothing: no listener, no ready, no chrome", () => {
    unframeThisPage()
    const listen = vi.spyOn(window, "addEventListener")
    start()
    expect(listen).not.toHaveBeenCalledWith("message", expect.anything())
    expect(sent(framed.posted)).toEqual([])
    deliver(editMessage(true), framed.studio)
    expect(overlayRoot()).toBeNull()
  })
})

describe("ready", () => {
  it("is sent once, with every feature, to the Studio origin only", () => {
    start()
    expect(framed.posted).toHaveBeenCalledTimes(1)
    expect(framed.posted).toHaveBeenCalledWith(
      { type: "supatype:ready", v: 1, features: ["live", "blocks", "fields"] },
      STUDIO,
    )
  })
})

describe("who is believed", () => {
  beforeEach(() => {
    renderPage()
    start()
  })

  it("ignores a message from an origin that is not Studio", () => {
    deliver(editMessage(true), framed.studio, "https://evil.example.com")
    expect(overlayRoot()).toBeNull()
  })

  it("ignores a message from a window that is not the one framing the page", () => {
    const other = document.body.appendChild(document.createElement("iframe")).contentWindow
    if (other === null) throw new Error("no window")
    deliver(editMessage(true), other)
    expect(overlayRoot()).toBeNull()
  })

  it("believes the framing window at the Studio origin", () => {
    deliver(editMessage(true), framed.studio)
    expect(overlayRoot()).not.toBeNull()
  })

  it("trusts nothing when no origin is named, and says so", () => {
    bridge.destroy()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    start({})
    deliver(editMessage(true), framed.studio)
    expect(overlayRoot()).toBeNull()
    expect(warn).toHaveBeenCalled()
  })

  it("trusts Supatype Cloud's Studio for a Cloud client URL, and not for another", () => {
    bridge.destroy()
    start({ clientUrl: "https://abc.supatype.io" })
    deliver(editMessage(true), framed.studio, "https://studio.supatype.com")
    expect(overlayRoot()).not.toBeNull()
    deliver(editMessage(false), framed.studio, "https://studio.supatype.com")
    bridge.destroy()
    start({ clientUrl: "https://abc.example.com" })
    deliver(editMessage(true), framed.studio, "https://studio.supatype.com")
    expect(overlayRoot()).toBeNull()
  })
})

describe("edit mode", () => {
  beforeEach(() => {
    renderPage()
    start()
  })

  it("draws nothing until edit is turned on, and removes all chrome when it is turned off", () => {
    hover(el('section[data-supatype-block="1"]'))
    expect(overlayRoot()).toBeNull()
    deliver(editMessage(true), framed.studio)
    hover(el('section[data-supatype-block="1"]'))
    expect(overlayRoot()?.querySelector(".bar")).not.toBeNull()
    deliver(editMessage(false), framed.studio)
    expect(overlayRoot()).toBeNull()
    expect(click(el('section[data-supatype-block="1"]')).defaultPrevented).toBe(false)
  })

  it("highlights the block Studio selects", () => {
    deliver(editMessage(true), framed.studio)
    deliver(selectMessage("sections", [2]), framed.studio)
    expect(overlayRoot()?.querySelectorAll(".outline.selected")).toHaveLength(1)
    deliver(selectMessage("sections", null), framed.studio)
    expect(overlayRoot()?.querySelectorAll(".outline.selected")).toHaveLength(0)
  })
})

describe("what the editor does on the page", () => {
  beforeEach(() => {
    renderPage()
    start()
    deliver(editMessage(true), framed.studio)
    framed.posted.mockClear()
  })

  it("posts block-select with the block's path when it is clicked", () => {
    click(el('section[data-supatype-block="1"]'))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-select", v: 1, field: "sections", path: [1] }])
  })

  it("gives a nested block a path through every container", () => {
    click(el("li[data-supatype-block='1']"))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-select", v: 1, field: "sections", path: [0, 1] }])
  })

  it("posts block-move from 2 to 0 when the handle of block 2 is dropped on block 0", () => {
    hover(el('section[data-supatype-block="2"]'))
    chromeButton("Drag to reorder").dispatchEvent(new Event("dragstart", { bubbles: true }))
    el('section[data-supatype-block="0"]').dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: [2], to: [0] }])
  })

  it("keeps the pressed handle on the page while the pointer moves over other blocks", () => {
    hover(el('section[data-supatype-block="0"]'))
    const handle = chromeButton("Drag to reorder")
    handle.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    hover(el('section[data-supatype-block="2"]'))
    expect(handle.isConnected).toBe(true)
    handle.dispatchEvent(new Event("dragstart", { bubbles: true }))
    el('section[data-supatype-block="2"]').dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: [0], to: [2] }])
  })

  it("lets the chrome follow the pointer again once a press ends without a drag", () => {
    hover(el('section[data-supatype-block="0"]'))
    const handle = chromeButton("Drag to reorder")
    handle.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    handle.dispatchEvent(new Event("pointerup", { bubbles: true }))
    hover(el('section[data-supatype-block="2"]'))
    expect(handle.isConnected).toBe(false)
  })

  it("does not move a block onto a block of another container", () => {
    hover(el('section[data-supatype-block="2"]'))
    chromeButton("Drag to reorder").dispatchEvent(new Event("dragstart", { bubbles: true }))
    el("li[data-supatype-block='0']").dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }))
    expect(sent(framed.posted)).toEqual([])
  })

  it("posts a move for the up and down buttons, and disables them at the ends", () => {
    hover(el('section[data-supatype-block="1"]'))
    chromeButton("Move up").click()
    chromeButton("Move down").click()
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-move", v: 1, field: "sections", from: [1], to: [0] },
      { type: "supatype:block-move", v: 1, field: "sections", from: [1], to: [2] },
    ])
    hover(el('section[data-supatype-block="2"]'))
    expect(chromeButton("Move down").disabled).toBe(true)
    hover(el('section[data-supatype-block="0"]'))
    expect(chromeButton("Move up").disabled).toBe(true)
  })

  it("posts duplicate and delete for the hovered block", () => {
    hover(el('section[data-supatype-block="2"]'))
    chromeButton("Duplicate block").click()
    chromeButton("Delete block").click()
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-duplicate", v: 1, field: "sections", path: [2] },
      { type: "supatype:block-delete", v: 1, field: "sections", path: [2] },
    ])
  })

  it("posts block-add at each gap, including after the last block", () => {
    hover(el('section[data-supatype-block="1"]'))
    const adds = [...(overlayRoot()?.querySelectorAll("button.add") ?? [])]
    expect(adds).toHaveLength(4)
    adds[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    adds[3]?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-add", v: 1, field: "sections", at: [1] },
      { type: "supatype:block-add", v: 1, field: "sections", at: [3] },
    ])
  })

  it("gives every toolbar button an accessible name", () => {
    hover(el('section[data-supatype-block="1"]'))
    const buttons = [...(overlayRoot()?.querySelectorAll("button") ?? [])]
    expect(buttons.length).toBeGreaterThan(5)
    for (const button of buttons) expect(button.getAttribute("aria-label")).toBeTruthy()
  })
})

describe("live data", () => {
  it("dispatches supatype:live on document, composed and bubbling, with the locale", () => {
    start()
    const seen: unknown[] = []
    const event = vi.fn()
    const listening = new AbortController()
    document.addEventListener(
      LIVE_EVENT,
      (received) => {
        event(received)
        if (received instanceof CustomEvent) seen.push(detailOf(received))
      },
      { signal: listening.signal },
    )
    deliver(livePreviewMessage("Post", { title: "Hi" }, { locale: "fr", defaultLocale: "en" }), framed.studio)
    expect(seen).toEqual([{ model: "Post", data: { title: "Hi" }, locale: "fr", defaultLocale: "en" }])
    expect(event.mock.calls[0]?.[0]).toMatchObject({ bubbles: true, composed: true })
    listening.abort()
  })

  it("reports no language from a Studio that sends none, and re-dispatches when the language changes", () => {
    const onData = vi.fn()
    const onLocale = vi.fn()
    start({ studioOrigin: STUDIO, onData, onLocale })
    deliver(livePreviewMessage("Post", { title: "Hi" }), framed.studio)
    expect(onData).toHaveBeenLastCalledWith({ model: "Post", data: { title: "Hi" }, locale: null, defaultLocale: null })
    deliver(localeMessage("de", "en"), framed.studio)
    expect(onLocale).toHaveBeenCalledWith({ locale: "de", defaultLocale: "en" })
    expect(onData).toHaveBeenLastCalledWith({ model: "Post", data: { title: "Hi" }, locale: "de", defaultLocale: "en" })
  })

  it("ignores live data from a stranger", () => {
    const onData = vi.fn()
    start({ studioOrigin: STUDIO, onData })
    deliver(livePreviewMessage("Post", { title: "Hi" }), framed.studio, "https://evil.example.com")
    expect(onData).not.toHaveBeenCalled()
  })
})
