// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TextEditing, plaintextOnlySupported, type TextInput } from "../src/text.js"
import { el } from "./helpers.js"

const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

function type(element: Element, text: string): void {
  element.textContent = text
  element.dispatchEvent(new Event("input", { bubbles: true }))
}

let input: ReturnType<typeof vi.fn<TextInput>>
let text: TextEditing | null = null

function start(plaintext = true): void {
  text = new TextEditing(input, plaintext)
}

beforeEach(() => {
  input = vi.fn<TextInput>()
  document.body.innerHTML = `
    <h1 data-supatype-field="title">Title</h1>
    <p id="keep" contenteditable="false" data-supatype-field="note">Note</p>
    <div id="mixed" data-supatype-field="body">Some <b>bold</b></div>
    <article data-supatype-richtext><p id="rich" data-supatype-field="article">Rich</p></article>
    <div data-supatype-editing><p id="editing" data-supatype-field="other">Typing</p></div>
    <section data-supatype-blocks="sections"><div data-supatype-block="2"><h2 data-supatype-field="heading">Hi</h2></div></section>`
})

afterEach(() => {
  text?.destroy()
  text = null
})

describe("which elements become editable", () => {
  it("makes plain text fields editable and leaves mixed and rich text alone", () => {
    start()
    expect(el("h1").getAttribute("contenteditable")).toBe("plaintext-only")
    expect(el("h2").getAttribute("contenteditable")).toBe("plaintext-only")
    expect(el("#mixed").hasAttribute("contenteditable")).toBe(false)
    expect(el("#rich").hasAttribute("contenteditable")).toBe(false)
    expect(el("#editing").hasAttribute("contenteditable")).toBe(false)
  })

  it("uses contenteditable true when plaintext-only is not supported, and jsdom does not support it", () => {
    expect(plaintextOnlySupported()).toBe(false)
    start(false)
    expect(el("h1").getAttribute("contenteditable")).toBe("true")
  })

  it("picks up a marked element that appears later, and gives back one that gains a child", () => {
    start()
    document.body.insertAdjacentHTML("beforeend", `<h3 data-supatype-field="late">Late</h3>`)
    text?.sync()
    expect(el("h3").getAttribute("contenteditable")).toBe("plaintext-only")
    el("h3").append(document.createElement("em"))
    text?.sync()
    expect(el("h3").hasAttribute("contenteditable")).toBe(false)
  })
})

describe("turning editing off", () => {
  it("restores every attribute exactly, including one that was already there", () => {
    const before = document.body.innerHTML
    start()
    expect(document.body.innerHTML).not.toBe(before)
    text?.destroy()
    expect(document.body.innerHTML).toBe(before)
    expect(el("#keep").getAttribute("contenteditable")).toBe("false")
  })

  it("sends what was waiting, and listens no more", () => {
    start()
    type(el("h1"), "Changed")
    text?.destroy()
    expect(input).toHaveBeenCalledTimes(1)
    type(el("h1"), "Again")
    expect(input).toHaveBeenCalledTimes(1)
  })
})

describe("what is sent", () => {
  it("batches typing to one message per frame, with the latest text", async () => {
    start()
    type(el("h1"), "A")
    type(el("h1"), "AB")
    type(el("h1"), "ABC")
    expect(input).not.toHaveBeenCalled()
    await frame()
    expect(input).toHaveBeenCalledTimes(1)
    expect(input).toHaveBeenCalledWith("title", "ABC", {})
  })

  it("sends the block path and sub name for a field inside a block", async () => {
    start()
    type(el("h2"), "Hello")
    await frame()
    expect(input).toHaveBeenCalledWith("sections", "Hello", { path: [{ field: "sections", index: 2 }], sub: "heading" })
  })

  it("sends at once on blur, and nothing again for the frame that follows", async () => {
    start()
    type(el("h1"), "Done")
    el("h1").dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    expect(input).toHaveBeenCalledTimes(1)
    await frame()
    expect(input).toHaveBeenCalledTimes(1)
  })

  it("ignores typing in a field it did not make editable", async () => {
    start()
    type(el("#rich"), "x")
    type(el("#mixed"), "x")
    await frame()
    expect(input).not.toHaveBeenCalled()
  })
})

describe("without plaintext-only", () => {
  it("blocks Enter in a field", () => {
    start(false)
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    el("h1").dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
  })

  it("lets Enter through with plaintext-only, where the browser keeps it plain", () => {
    start(true)
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    el("h1").dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)
  })

  it("inserts only the plain text of a paste", () => {
    start(false)
    const insert = vi.fn(() => true)
    Object.defineProperty(document, "execCommand", { value: insert, configurable: true })
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => "a\nb" } })
    el("h1").dispatchEvent(paste)
    expect(paste.defaultPrevented).toBe(true)
    expect(insert).toHaveBeenCalledWith("insertText", false, "a b")
    Reflect.deleteProperty(document, "execCommand")
  })
})

describe("an echo arriving while the person types", () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  /** Type "A", "AB", "ABC" with a frame between, so "A" and "AB" are sent and "ABC" is still being typed. */
  async function typeThreeLetters(): Promise<void> {
    start()
    const heading = el("h1")
    if (!(heading instanceof HTMLElement)) throw new Error("h1 is not an HTML element")
    heading.setAttribute("tabindex", "0")
    heading.focus()
    for (const typed of ["A", "AB", "ABC"]) {
      type(heading, typed)
      if (typed !== "ABC") await frame()
    }
    await settle()
  }

  it("puts back the typed text when an older send is echoed after newer typing", async () => {
    await typeThreeLetters()
    el("h1").textContent = "A"
    await settle()
    expect(el("h1").textContent).toBe("ABC")
  })

  it("accepts the echo of the text just sent, and forgets the older sends", async () => {
    await typeThreeLetters()
    await frame()
    el("h1").textContent = "ABC"
    await settle()
    el("h1").textContent = "A"
    await settle()
    expect(el("h1").textContent).toBe("A")
  })

  it("takes a text that matches nothing sent as a change from outside", async () => {
    await typeThreeLetters()
    el("h1").textContent = "Somebody else"
    await settle()
    expect(el("h1").textContent).toBe("Somebody else")
    el("h1").textContent = "A"
    await settle()
    expect(el("h1").textContent).toBe("A")
  })
})
