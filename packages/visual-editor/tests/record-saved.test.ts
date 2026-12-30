// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { editMessage, livePreviewMessage, recordSavedMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge } from "../src/bridge.js"
import { SAVED_EVENT } from "../src/index.js"
import { reloadPage, restoreScroll } from "../src/reload.js"
import { STUDIO, deliver, el, frameThisPage, unframeThisPage, type Framed } from "./helpers.js"
import { UNIT_1, UNIT_2, open, renderUnits, values } from "./record-helpers.js"

vi.mock("../src/reload.js", async (original) => ({
  ...(await original<typeof import("../src/reload.js")>()),
  reloadPage: vi.fn(),
}))

let framed: Framed
let bridge: Bridge

const saved = (fields: string[], record = UNIT_1): void => deliver(recordSavedMessage(record, fields), framed.studio)
const settle = (): void => { vi.advanceTimersByTime(5000) }

beforeEach(() => {
  vi.useFakeTimers()
  renderUnits()
  framed = frameThisPage()
  bridge = createBridge({ studioOrigin: STUDIO })
  open(framed)
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("after a save", () => {
  it("tells the page with a cancelable event, and does not reload a page that reads again itself", () => {
    const heard = vi.fn((event: Event) => event.preventDefault())
    document.addEventListener(SAVED_EVENT, heard, { once: true })
    saved(["price"])
    settle()
    const event = heard.mock.calls[0]?.[0]
    expect(event).toBeInstanceOf(CustomEvent)
    expect(event).toMatchObject({ cancelable: true, detail: { model: "unit", id: "1", fields: ["price"] } })
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it("does not reload when every saved field was painted", () => {
    saved(["name", "summary"])
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it.each([["price"], ["photos"], ["sections"]])("reloads when %s is shown unpainted or not marked", (field) => {
    saved([field])
    settle()
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it("counts a field painted again after Studio had cleared it", () => {
    deliver(livePreviewMessage("Unit", values({ name: null })), framed.studio)
    deliver(livePreviewMessage("Unit", values({ name: "Lodge" })), framed.studio)
    saved(["name"])
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it("still knows what it painted after editing is closed", () => {
    deliver(editMessage(false), framed.studio)
    saved(["name"])
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it("does not reload for a record the page does not show", () => {
    saved(["price"], { model: "unit", id: "9" })
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it("gives one reload for several saves", () => {
    saved(["price"])
    vi.advanceTimersByTime(1000)
    saved(["name"], UNIT_2)
    saved(["price"])
    expect(reloadPage).not.toHaveBeenCalled()
    settle()
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it("waits while the person is typing in the page", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const name = el("#name1")
    name.setAttribute("tabindex", "0")
    if (name instanceof HTMLElement) name.focus()
    saved(["price"])
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
    if (name instanceof HTMLElement) name.blur()
    settle()
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it("repaints before the save, so a value changed in Studio needs no reload", () => {
    deliver(livePreviewMessage("Unit", values({ name: "Lodge" })), framed.studio)
    saved(["name"])
    settle()
    expect(reloadPage).not.toHaveBeenCalled()
  })
})

describe("scroll after a reload", () => {
  const remember = (href: string): void => sessionStorage.setItem("supatype:scroll", JSON.stringify([href, 0, 300]))

  it("scrolls back once, and only on the same address", () => {
    const scrolled = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
    remember("https://elsewhere.example.com/")
    restoreScroll()
    settle()
    expect(scrolled).not.toHaveBeenCalled()
    remember(location.href)
    restoreScroll()
    settle()
    expect(scrolled).toHaveBeenCalledWith(0, 300)
    expect(sessionStorage.getItem("supatype:scroll")).toBeNull()
  })

  it("gives up as soon as the person moves", () => {
    const scrolled = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
    remember(location.href)
    restoreScroll()
    window.dispatchEvent(new Event("wheel"))
    settle()
    expect(scrolled).not.toHaveBeenCalled()
  })
})
