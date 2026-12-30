// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockPathOf, editMessage, fieldInputMessage, livePreviewMessage, localeMessage, selectMessage } from "@supatype/client/bindings"
import { findBlock } from "../src/markers.js"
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
      { type: "supatype:ready", v: 1, features: ["live", "blocks", "fields", "text", "richtext"], records: true },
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
    deliver(selectMessage("sections", blockPathOf("sections", 2)), framed.studio)
    expect(overlayRoot()?.querySelectorAll(".outline.selected")).toHaveLength(1)
    deliver(selectMessage("sections", null), framed.studio)
    expect(overlayRoot()?.querySelectorAll(".outline.selected")).toHaveLength(0)
  })

  it("tags the block being edited with its name, and keeps the tag while another block is hovered", () => {
    deliver(editMessage(true), framed.studio)
    hover(el('section[data-supatype-block="1"]'))
    expect(overlayRoot()?.querySelector(".tag")).toBeNull()
    deliver(selectMessage("sections", blockPathOf("sections", 0)), framed.studio)
    expect(overlayRoot()?.querySelector(".tag")?.textContent).toBe("Editing: Hero")
    hover(el('section[data-supatype-block="2"]'))
    expect(overlayRoot()?.querySelector(".tag")?.textContent).toBe("Editing: Hero")
    deliver(selectMessage("sections", null), framed.studio)
    expect(overlayRoot()?.querySelector(".tag")).toBeNull()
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
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-select", v: 1, field: "sections", path: blockPathOf("sections", 1) }])
  })

  it("gives a nested block a path through every container", () => {
    click(el("li[data-supatype-block='1']"))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-select", v: 1, field: "sections", path: blockPathOf("sections", 0, { field: "items", index: 1 }) }])
  })

  it("posts a move for the up and down buttons, and disables them at the ends", () => {
    hover(el('section[data-supatype-block="1"]'))
    chromeButton("Move up").click()
    chromeButton("Move down").click()
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-move", v: 1, field: "sections", from: blockPathOf("sections", 1), to: blockPathOf("sections", 0) },
      { type: "supatype:block-move", v: 1, field: "sections", from: blockPathOf("sections", 1), to: blockPathOf("sections", 2) },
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
      { type: "supatype:block-duplicate", v: 1, field: "sections", path: blockPathOf("sections", 2) },
      { type: "supatype:block-delete", v: 1, field: "sections", path: blockPathOf("sections", 2) },
    ])
  })

  it("posts block-add at the gaps either side of the hovered block, including after the last", () => {
    hover(el('section[data-supatype-block="2"]'))
    const adds = [...(overlayRoot()?.querySelectorAll("button.add") ?? [])]
    expect(adds).toHaveLength(2)
    adds[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    adds[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-add", v: 1, field: "sections", at: blockPathOf("sections", 2) },
      { type: "supatype:block-add", v: 1, field: "sections", at: blockPathOf("sections", 3) },
    ])
  })

  it("shows no add points until a block is hovered, even with one selected", () => {
    click(el('section[data-supatype-block="1"]'))
    expect(overlayRoot()?.querySelectorAll("button.add")).toHaveLength(0)
  })

  it("lets the selected block go and tells Studio when the page is clicked outside every block", () => {
    click(el('section[data-supatype-block="1"]'))
    framed.posted.mockClear()
    click(el("main"))
    expect(overlayRoot()?.querySelector(".outline.selected")).toBeNull()
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-deselect", v: 1 }])
  })

  it("gives every toolbar button an accessible name", () => {
    hover(el('section[data-supatype-block="1"]'))
    const buttons = [...(overlayRoot()?.querySelectorAll("button") ?? [])]
    expect(buttons.length).toBeGreaterThan(5)
    for (const button of buttons) expect(button.getAttribute("aria-label")).toBeTruthy()
  })
})

describe("a block that holds two blocks fields", () => {
  const left = (index: number): ReturnType<typeof blockPathOf> => blockPathOf("sections", 0, { field: "left", index })
  const right = (index: number): ReturnType<typeof blockPathOf> => blockPathOf("sections", 0, { field: "right", index })

  beforeEach(() => {
    document.body.innerHTML = `
      <main data-supatype-blocks="sections">
        <section data-supatype-block="0">
          <div data-supatype-blocks="left"><p data-supatype-block="0" id="l0">a</p><p data-supatype-block="1" id="l1">b</p></div>
          <div data-supatype-blocks="right"><p data-supatype-block="0" id="r0">c</p><p data-supatype-block="1" id="r1">d</p></div>
        </section>
      </main>`
    start()
    deliver(editMessage(true), framed.studio)
    framed.posted.mockClear()
  })

  it("names the field each nested block is in, so index 1 of left and of right differ", () => {
    click(el("#l1"))
    click(el("#r1"))
    expect(sent(framed.posted)).toEqual([
      { type: "supatype:block-select", v: 1, field: "sections", path: left(1) },
      { type: "supatype:block-select", v: 1, field: "sections", path: right(1) },
    ])
  })

  it("highlights the block of the field Studio names, not the same index in the other", () => {
    deliver(selectMessage("sections", right(0)), framed.studio)
    const outline = overlayRoot()?.querySelector(".outline.selected")
    expect(outline).not.toBeNull()
    expect(findBlock("sections", right(0))?.id).toBe("r0")
    expect(findBlock("sections", left(0))?.id).toBe("l0")
    expect(findBlock("sections", blockPathOf("sections", 0, { field: "middle", index: 0 }))).toBeNull()
  })

  it("posts a move inside the field the block is in", () => {
    hover(el("#r0"))
    chromeButton("Move down").click()
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-move", v: 1, field: "sections", from: right(0), to: right(1) }])
  })

  it("posts an add at a gap of the field it belongs to", () => {
    hover(el("#r0"))
    const adds = [...(overlayRoot()?.querySelectorAll("button.add") ?? [])]
    adds[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-add", v: 1, field: "sections", at: right(1) }])
  })

  it("reads the field from the block's own marker when no container is marked", () => {
    document.body.innerHTML = `
      <section data-supatype-block="0" data-supatype-block-of="sections">
        <p data-supatype-block="3" data-supatype-block-of="right" id="bare">x</p>
      </section>`
    click(el("#bare"))
    expect(sent(framed.posted)).toEqual([{ type: "supatype:block-select", v: 1, field: "sections", path: right(3) }])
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

describe("typing on the page", () => {
  const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

  beforeEach(() => {
    document.body.innerHTML = `
      <h1 data-supatype-field="title">Title</h1>
      <section data-supatype-block="0" data-supatype-block-of="sections"><p data-supatype-field="copy">Copy</p><a href="/x"><span id="linked" data-supatype-field="cta">Go</span></a></section>
      <div data-supatype-editing><section data-supatype-block="1" data-supatype-block-of="sections"><i id="inner">in rich text</i></section></div>`
    start()
    deliver(editMessage(true), framed.studio)
  })

  it("posts a field-input for a typed field, and none while editing is off", async () => {
    el("h1").textContent = "New title"
    el("h1").dispatchEvent(new Event("input", { bubbles: true }))
    await nextFrame()
    expect(sent(framed.posted)).toContainEqual(fieldInputMessage("title", "New title"))
    deliver(editMessage(false), framed.studio)
    expect(el("h1").hasAttribute("contenteditable")).toBe(false)
  })

  it("posts the block path and sub for text inside a block", async () => {
    el("p").textContent = "Changed"
    el("p").dispatchEvent(new Event("input", { bubbles: true }))
    await nextFrame()
    expect(sent(framed.posted)).toContainEqual(fieldInputMessage("sections", "Changed", { path: blockPathOf("sections", 0), sub: "copy" }))
  })

  it("draws no box at rest, a faint one on hover and a firm one on focus", () => {
    expect(overlayRoot()?.querySelectorAll(".text")).toHaveLength(0)
    hover(el("h1"))
    expect(overlayRoot()?.querySelectorAll(".text:not(.focused)")).toHaveLength(1)
    el("h1").dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    expect(overlayRoot()?.querySelectorAll(".text.focused")).toHaveLength(1)
    el("h1").dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    expect(overlayRoot()?.querySelectorAll(".text.focused")).toHaveLength(0)
  })

  it("selects the block on a click in its text without stopping the caret, and still stops a link around the text", () => {
    const inBlock = click(el("p"))
    expect(inBlock.defaultPrevented).toBe(false)
    expect(sent(framed.posted)).toContainEqual(expect.objectContaining({ type: "supatype:block-select", field: "sections" }))
    expect(click(el("#linked")).defaultPrevented).toBe(true)
    const nonField = click(el('section[data-supatype-block="0"]'))
    expect(nonField.defaultPrevented).toBe(true)
  })

  it("does not select, outline or edit anything inside an element the rich text module is editing", () => {
    const before = sent(framed.posted).length
    expect(click(el("#inner")).defaultPrevented).toBe(false)
    hover(el("#inner"))
    expect(sent(framed.posted)).toHaveLength(before)
    expect(overlayRoot()?.querySelectorAll(".outline, .text")).toHaveLength(0)
  })
})
