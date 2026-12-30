// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browseMessage, recordOpenMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge } from "../src/bridge.js"
import { STUDIO, chromeButton, click, deliver, el, frameThisPage, hover, sent, unframeThisPage, type Framed } from "./helpers.js"
import { UNIT_1, UNIT_2, nextFrame, open, renderUnits, zoomOf } from "./record-helpers.js"

let framed: Framed
let bridge: Bridge

const pencils = (): string[] =>
  [...document.querySelectorAll("[data-supatype-overlay]")]
    .flatMap((host) => [...(host.shadowRoot?.querySelectorAll("button") ?? [])])
    .map((button) => button.getAttribute("aria-label") ?? "")
    .filter((label) => label.startsWith("Edit "))

const pencil = (label: string): HTMLButtonElement => {
  for (const host of document.querySelectorAll("[data-supatype-overlay]")) {
    const found = host.shadowRoot?.querySelector(`button[aria-label="${label}"]`)
    if (found instanceof HTMLButtonElement) return found
  }
  return chromeButton(label)
}

beforeEach(() => {
  renderUnits()
  framed = frameThisPage()
  bridge = createBridge({ studioOrigin: STUDIO })
  framed.posted.mockClear()
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  getSelection()?.removeAllRanges()
  vi.restoreAllMocks()
})

describe("browsing", () => {
  beforeEach(() => deliver(browseMessage(true), framed.studio))

  it("offers a pencil for the innermost marked field, else the record, and none outside records", () => {
    hover(el("#name1"))
    expect(pencils()).toEqual(["Edit name"])
    hover(el("#two"))
    expect(pencils()).toEqual(["Edit unit"])
    hover(el("#outside"))
    expect(pencils()).toEqual([])
  })

  it("draws the pencil larger where Studio shows the page smaller, and at its own size again", async () => {
    const drawn = (): string => zoomOf(pencil("Edit name"))
    hover(el("#name1"))
    expect(drawn()).toBe("1")
    deliver(browseMessage(true, 0.5), framed.studio)
    await nextFrame()
    expect(drawn()).toBe("2")
    deliver(browseMessage(true), framed.studio)
    await nextFrame()
    expect(drawn()).toBe("1")
  })

  it("opens a marked field that is clicked, and keeps the click from the page", () => {
    const heard = vi.fn()
    el("#name2").addEventListener("click", heard)
    const event = click(el("#name2"))
    expect(event.defaultPrevented).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_2, "name")])
  })

  it("opens the model's field for text inside a block", () => {
    click(el("#copy1"))
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_1, "sections")])
  })

  it("leaves a link, a button, what is inside them, and a record's own space to the page", () => {
    for (const selector of ["#link1", "#summary1", "#save1", "#summary2", "#one", "#outside"]) {
      expect(click(el(selector)).defaultPrevented, selector).toBe(false)
    }
    expect(sent(framed.posted)).toEqual([])
  })

  it("does not open anything when the click ends a text selection", () => {
    getSelection()?.selectAllChildren(el("#name1"))
    expect(click(el("#name1")).defaultPrevented).toBe(false)
    expect(sent(framed.posted)).toEqual([])
  })

  it("opens a field in a link, or a whole record, with the pencil", () => {
    hover(el("#summary1"))
    pencil("Edit summary").click()
    hover(el("#two"))
    pencil("Edit unit").click()
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_1, "summary"), recordOpenMessage(UNIT_2)])
  })

  it("gives fields outside links a tab stop that Enter opens, and takes it back", () => {
    expect(el("#name1").getAttribute("tabindex")).toBe("0")
    expect(el("#summary1").hasAttribute("tabindex")).toBe(false)
    el("#name1").dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    expect(pencils()).toEqual(["Edit name"])
    el("#name1").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_1, "name")])
    deliver(browseMessage(false), framed.studio)
    expect(el("#name1").hasAttribute("tabindex")).toBe(false)
    expect(pencils()).toEqual([])
    expect(click(el("#name1")).defaultPrevented).toBe(false)
  })

  it("looks for tab stops only when elements or markers change, not on a scroll or new words", async () => {
    const settled = async (): Promise<void> => {
      await nextFrame()
      await nextFrame()
    }
    await settled()
    const queried = vi.spyOn(document, "querySelectorAll")

    window.dispatchEvent(new Event("scroll"))
    await settled()
    el("#name1").textContent = "Lodge"
    el("#name1").setAttribute("class", "large")
    await settled()
    expect(queried).not.toHaveBeenCalled()

    el("#two").insertAdjacentHTML("beforeend", '<p data-supatype-field="price" id="price2">£90</p>')
    await settled()
    expect(el("#price2").getAttribute("tabindex")).toBe("0")

    el("#two").insertAdjacentHTML("beforeend", '<p id="note2">Dry</p>')
    await settled()
    el("#note2").setAttribute("data-supatype-field", "copy")
    await settled()
    expect(el("#note2").getAttribute("tabindex")).toBe("0")
  })

  it("puts the caret in the clicked field once its record is being edited", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    click(el("#name1"))
    open(framed)
    expect(document.activeElement).toBe(el("#name1"))
    expect(getSelection()?.anchorOffset).toBe("Cabin".length)
  })

  it("puts the caret where the person clicked", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const text = el("#name1").firstChild
    if (text === null) throw new Error("no text")
    getSelection()?.collapse(text, 2)
    click(el("#name1"))
    getSelection()?.removeAllRanges()
    open(framed)
    expect(getSelection()?.anchorOffset).toBe(2)
  })

  it("leaves the focus where it is when the person has moved outside the page", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    click(el("#name1"))
    open(framed)
    expect(document.activeElement).toBe(document.body)
  })

  it("switches records: another record's fields still open while one is edited", () => {
    open(framed)
    framed.posted.mockClear()
    expect(click(el("#name2")).defaultPrevented).toBe(true)
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_2, "name")])
  })

  it("draws no second outline where the open record's editor has its own", async () => {
    open(framed)
    await nextFrame()
    hover(el("#name1"))
    expect(pencils()).toEqual([])
    hover(el("#price1"))
    expect(pencils()).toEqual(["Edit price"])
  })

  it("leaves a block of the open record to the editor", () => {
    open(framed)
    framed.posted.mockClear()
    click(el("#copy1"))
    expect(sent(framed.posted)).toEqual([expect.objectContaining({ type: "supatype:block-select", field: "sections" })])
  })

  it("selects a field of the open record that cannot be typed in", () => {
    open(framed)
    framed.posted.mockClear()
    click(el("#price1"))
    expect(sent(framed.posted)).toEqual([recordOpenMessage(UNIT_1, "price")])
    expect(el("#price1").hasAttribute("contenteditable")).toBe(false)
  })
})
