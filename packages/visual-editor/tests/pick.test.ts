// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isObject } from "../src/objects.js"
import { listenForPicks } from "../src/pick.js"
import { click, deliver, el, frameThisPage, overlayRoot, sent, STUDIO, unframeThisPage, type Framed } from "./helpers.js"

let framed: Framed
let undo: () => void

const PAGE = `
  <main>
    <section class="hero" data-supatype-model="Unit" data-supatype-record="12">
      <h1 id="title" data-supatype-field="name">Luxury   <span>glamp</span>ing</h1>
      <p style="display:none">hidden words</p>
    </section>
    <a href="#away">Book now</a>
    <button type="button" aria-label="Open the menu"><span style="display:none">x</span></button>
    <form><label for="email">Your email</label><input id="email" value="secret@example.com"><textarea>typed secret</textarea></form>
    <div class="wrap">Note <input value="another secret"><select><option>chosen secret</option></select> ends</div>
  </main>`

beforeEach(() => {
  framed = frameThisPage()
  document.body.innerHTML = PAGE
  undo = listenForPicks(new Set([STUDIO]))
  framed.posted.mockClear()
})
afterEach(() => {
  undo()
  unframeThisPage()
  document.body.innerHTML = ""
  vi.restoreAllMocks()
})

const start = (scale?: number): void => deliver({ type: "supatype:pick-start", ...(scale !== undefined && { scale }) }, framed.studio)
const stop = (): void => deliver({ type: "supatype:pick-stop" }, framed.studio)
interface Picked {
  type: string
  part: Record<string, string>
  more: boolean
}
const isPicked = (message: unknown): message is Picked => isObject(message) && message["type"] === "supatype:picked"
const picks = (): Picked[] => sent(framed.posted).filter(isPicked)
const outlines = (): number => overlayRoot()?.querySelectorAll(".outline").length ?? 0
const point = (element: Element): void => void element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
const key = (element: Element, type: "keydown" | "keyup", name: string, more: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, ...more })
  element.dispatchEvent(event)
  return event
}

describe("pick.js", () => {
  it("says it has loaded, to the trusted origin only", () => {
    undo()
    framed.posted.mockClear()
    undo = listenForPicks(new Set([STUDIO]))
    expect(framed.posted.mock.calls).toEqual([[{ type: "supatype:pick-loaded" }, STUDIO]])
  })

  it("answers that it has started, and outlines what is under the pointer", () => {
    start()
    expect(framed.posted).toHaveBeenCalledWith({ type: "supatype:pick-started" }, STUDIO)
    expect(outlines()).toBe(0)
    point(el("#title"))
    expect(outlines()).toBe(1)
  })

  it("draws a thicker line on a page shown smaller", () => {
    start(0.25)
    point(el("#title"))
    expect(overlayRoot()?.querySelector<HTMLElement>(".outline")?.style.borderWidth).toBe("8px")
  })

  it("picks a part, sends only its description, and ends", () => {
    start()
    const event = click(el("#title"))
    expect(event.defaultPrevented).toBe(true)
    expect(picks()).toEqual([
      {
        type: "supatype:picked",
        more: false,
        part: {
          path: "/",
          tag: "h1",
          text: "Luxury glamping",
          selector: "main > section.hero > h1#title",
          model: "Unit",
          record: "12",
          field: "name",
        },
      },
    ])
    expect(overlayRoot()).toBeNull()
  })

  it("runs none of the app's handlers and follows no link", () => {
    const heard = vi.fn()
    const link = el("a")
    for (const type of ["click", "pointerdown", "mousedown", "touchstart", "touchend", "mouseup"]) {
      link.addEventListener(type, heard)
      window.addEventListener(type, heard, true)
    }
    start()
    for (const type of ["pointerdown", "touchstart", "touchend", "mousedown", "mouseup"]) link.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
    expect(click(link).defaultPrevented).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    for (const type of ["click", "pointerdown", "mousedown", "touchstart", "touchend", "mouseup"]) window.removeEventListener(type, heard, true)
  })

  it("moves no focus on a press, but leaves a finger free to scroll", () => {
    start()
    const press = (type: string): boolean => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      el("a").dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(press("mousedown")).toBe(true)
    expect(press("touchstart")).toBe(false)
    expect(press("submit")).toBe(true)
  })

  it("never sends what is typed or chosen in a field", () => {
    for (const selector of ["#email", "textarea", ".wrap", "form"]) {
      start()
      click(el(selector))
    }
    expect(JSON.stringify(sent(framed.posted))).not.toContain("secret")
    expect(picks().map(({ part }) => [part["tag"], part["label"], part["text"]])).toEqual([
      ["input", "Your email", ""],
      ["textarea", undefined, ""],
      ["div", undefined, "Note ends"],
      ["form", undefined, "Your email"],
    ])
  })

  it("names a part by its label and leaves out what is not shown", () => {
    start()
    click(el("section"))
    start()
    click(el("button"))
    expect(picks().map(({ part }) => [part["label"], part["text"]])).toEqual([
      [undefined, "Luxury glamping"],
      ["Open the menu", ""],
    ])
  })

  it("cuts long text and a deep path", () => {
    document.body.innerHTML = `<div><div><div><div><div><div><div><p class="${"c".repeat(400)}">${"word ".repeat(100)}</p></div></div></div></div></div></div></div>`
    start()
    click(el("p"))
    const part = picks()[0]?.part ?? {}
    expect(part["text"]).toHaveLength(200)
    expect(part["selector"]?.split(" > ")).toHaveLength(6)
    expect(part["selector"]?.length).toBeLessThanOrEqual(300)
  })

  it("ignores any other window and any other origin", () => {
    deliver({ type: "supatype:pick-start" }, framed.studio, "https://elsewhere.example")
    deliver({ type: "supatype:pick-start" }, window)
    expect(framed.posted).not.toHaveBeenCalled()
    expect(click(el("#title")).defaultPrevented).toBe(false)
    start()
    deliver({ type: "supatype:pick-stop" }, window)
    deliver({ type: "supatype:pick-stop" }, framed.studio, "https://elsewhere.example")
    expect(click(el("#title")).defaultPrevented).toBe(true)
  })

  it("keeps Studio's messages from the app", () => {
    const heard = vi.fn()
    window.addEventListener("message", heard)
    start()
    stop()
    window.removeEventListener("message", heard)
    expect(heard).not.toHaveBeenCalled()
  })

  it("ends on Escape and says so", () => {
    start()
    point(el("#title"))
    key(el("a"), "keydown", "Escape")
    expect(framed.posted).toHaveBeenCalledWith({ type: "supatype:pick-ended" }, STUDIO)
    expect(overlayRoot()).toBeNull()
    expect(click(el("#title")).defaultPrevented).toBe(false)
  })

  it("keeps on while Ctrl or Cmd is held", () => {
    start()
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) el("#title").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...held }))
    click(el("a"))
    expect(picks().map(({ more, part }) => [part["tag"], more])).toEqual([["h1", true], ["h1", true], ["a", false]])
    expect(overlayRoot()).toBeNull()
  })

  it("picks the focused part with Enter, and lets Tab through", () => {
    const heard = vi.fn()
    const button = el("button")
    button.addEventListener("keydown", heard)
    start()
    button.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    expect(outlines()).toBe(1)
    expect(key(button, "keydown", "Tab").defaultPrevented).toBe(false)
    heard.mockClear()
    expect(key(button, "keydown", "Enter").defaultPrevented).toBe(true)
    expect(key(button, "keyup", "Enter").defaultPrevented).toBe(true)
    expect(heard).not.toHaveBeenCalled()
    expect(picks().map(({ part }) => part["label"])).toEqual(["Open the menu"])
  })

  it("picks nothing from an Enter pressed before it started", () => {
    start()
    key(el("a"), "keyup", "Enter")
    expect(picks()).toEqual([])
  })

  it("leaves nothing behind", () => {
    const html = document.documentElement.outerHTML
    const heard = vi.fn()
    start()
    point(el("#title"))
    stop()
    expect(document.documentElement.outerHTML).toBe(html)
    el("a").addEventListener("click", heard)
    expect(click(el("a")).defaultPrevented).toBe(false)
    expect(heard).toHaveBeenCalledOnce()
  })
})
