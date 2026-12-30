// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockPathOf, browseMessage, editMessage, fieldInputMessage, livePreviewMessage, selectMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge } from "../src/bridge.js"
import { blockLocation } from "../src/markers.js"
import { PageContext } from "../src/page-context.js"
import { Scope } from "../src/scope.js"
import { STUDIO, click, deliver, el, frameThisPage, hover, overlayRoot, sent, unframeThisPage, type Framed } from "./helpers.js"
import { UNIT_2, nextFrame, open, renderUnits, type, values, zoomOf } from "./record-helpers.js"

let framed: Framed
let bridge: Bridge

const typable = (): string[] => [...document.querySelectorAll("[contenteditable]")].map((element) => element.id)

/** Studio's values changing while the record stays open. */
const studio = (data: Record<string, unknown>): void => deliver(livePreviewMessage("Unit", data), framed.studio)

beforeEach(() => {
  renderUnits()
  framed = frameThisPage()
  bridge = createBridge({ studioOrigin: STUDIO })
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  vi.restoreAllMocks()
})

describe("editing one record", () => {
  it("makes typable only that record's fields that show the saved text, every copy of them", () => {
    open(framed)
    expect(typable()).toEqual(["name1", "summary1", "copy1", "again1"])
  })

  it("compares a localized value in the shown language, else the default one", () => {
    deliver(livePreviewMessage("Unit", values({ name: { en: "Cabin", fr: "Cabane" } }), { locale: "de", defaultLocale: "en" }), framed.studio)
    deliver(editMessage(true, { model: "unit", id: "1" }), framed.studio)
    expect(typable()).toContain("name1")
  })

  it("draws the open record's toolbar at the pencil's size, whichever came first, and just above its block", () => {
    vi.spyOn(el("#block1"), "getBoundingClientRect").mockReturnValue(new DOMRect(10, 200, 300, 80))
    const bar = (): HTMLElement => {
      hover(el("#block1"))
      const found = [...document.querySelectorAll("[data-supatype-overlay]")].map((host) => host.shadowRoot?.querySelector(".bar[role=toolbar]")).find((bar) => bar != null)
      if (!(found instanceof HTMLElement)) throw new Error("no toolbar")
      return found
    }
    deliver(browseMessage(true, 0.5), framed.studio)
    open(framed)
    expect([zoomOf(bar()), bar().style.top]).toEqual(["2", "148px"])
    deliver(browseMessage(true), framed.studio)
    expect([zoomOf(bar()), bar().style.top]).toEqual(["1", "174px"])
  })

  it("sends what is typed", async () => {
    open(framed)
    framed.posted.mockClear()
    type(el("#name1"), "Cabins")
    await nextFrame()
    expect(sent(framed.posted)).toEqual([fieldInputMessage("name", "Cabins")])
  })

  it("leaves the rest of the page working, and the record's own links and buttons", () => {
    open(framed)
    framed.posted.mockClear()
    for (const selector of ["#name2", "#save1", "#blocklink", "#outside"]) {
      expect(click(el(selector)).defaultPrevented, selector).toBe(false)
    }
    expect(sent(framed.posted)).toEqual([])
    expect(click(el("#summary1")).defaultPrevented).toBe(true)
  })

  it("finds blocks only in that record", () => {
    open(framed, UNIT_2, values({ name: "Barn" }, "2"))
    framed.posted.mockClear()
    hover(el("#block1"))
    expect(overlayRoot()?.querySelector(".bar")).toBeNull()
    deliver(selectMessage("sections", blockPathOf("sections", 0)), framed.studio)
    expect(overlayRoot()?.querySelector(".outline")).toBeNull()
    click(el("#block1"))
    expect(sent(framed.posted)).toEqual([])
  })

  it("does not put a block around a record into the paths inside it", () => {
    document.body.innerHTML = `<main data-supatype-blocks="rows"><div data-supatype-block="0">
      <article data-supatype-model="unit" data-supatype-record="1"><h2 data-supatype-field="name" id="n">Cabin</h2>
      <section data-supatype-block="1" data-supatype-block-of="sections" id="b">x</section></article></div></main>`
    open(framed)
    expect(blockLocation(el("#b"))).toEqual({ field: "sections", path: blockPathOf("sections", 1) })
    expect(typable()).toEqual(["n"])
  })

  it("moves to another record with the new one's values, never painting the old one with them", () => {
    open(framed)
    studio(values({ name: "Barn" }, "2"))
    expect(el("#name1").textContent).toBe("Cabin")
    deliver(editMessage(true, UNIT_2), framed.studio)
    expect(typable()).toEqual(["name2"])
  })

  it("keeps Page mode as it was: every marked field, whatever it shows", () => {
    deliver(editMessage(true), framed.studio)
    expect(typable()).toEqual(["name1", "price1", "summary1", "copy1", "name2", "summary2", "again1", "outside"])
  })
})

describe("what the rich text editors hear", () => {
  it("is only the edited record's values", () => {
    const context = new PageContext(() => undefined)
    context.scope = new Scope({ model: "unit", id: "1" })
    const heard = vi.fn()
    context.onLive(heard)
    const live = { model: "Unit", locale: null, defaultLocale: null }
    context.publish({ ...live, data: { id: "2" } })
    expect(heard).not.toHaveBeenCalled()
    context.publish({ ...live, data: { id: "1" } })
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe("values changed in Studio", () => {
  beforeEach(() => open(framed))

  it("are written into the typable fields, keeping the page's own text node", () => {
    const node = el("#name1").firstChild
    studio(values({ name: "Lodge" }))
    expect(el("#name1").textContent).toBe("Lodge")
    expect(el("#again1").textContent).toBe("Lodge")
    expect(el("#name1").firstChild).toBe(node)
    expect(el("#name2").textContent).toBe("Barn")
    expect(el("#price1").textContent).toBe("£120 a night")
  })

  it("do not overwrite the field being typed in", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const name = el("#name1")
    name.setAttribute("tabindex", "0")
    if (name instanceof HTMLElement) name.focus()
    studio(values({ name: "Lodge" }))
    expect(name.textContent).toBe("Cabin")
    expect(el("#again1").textContent).toBe("Lodge")
  })

  it("leave alone a record whose values have not arrived, when another model's do", () => {
    deliver(livePreviewMessage("Home", { name: "Welcome" }), framed.studio)
    expect(el("#name1").textContent).toBe("Cabin")
  })

  it("do not bring back a late echo of older typing", async () => {
    type(el("#name1"), "Cab")
    await nextFrame()
    type(el("#name1"), "Cabi")
    await nextFrame()
    studio(values({ name: "Cab" }))
    expect(el("#name1").textContent).toBe("Cabi")
    studio(values({ name: "Cabi" }))
    studio(values({ name: "Cabin" }))
    expect(el("#name1").textContent).toBe("Cabin")
  })
})
