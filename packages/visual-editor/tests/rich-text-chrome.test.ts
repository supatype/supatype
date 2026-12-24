// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { createChromeHost } from "../src/rich-text/chrome-host.js"
import { installPageTheme, PAGE_THEME_CSS } from "../src/rich-text/page-theme.js"
import { swapAssets } from "../src/rich-text/assets.js"
import { fieldLocation } from "../src/field-location.js"
import { fakeContext } from "./rich-text-fixtures.js"

afterEach(() => { document.body.innerHTML = ""; document.head.innerHTML = "" })

describe("createChromeHost", () => {
  it("adds one marked host with a shadow root holding the styles and the container", () => {
    const chrome = createChromeHost()
    expect(chrome.host.localName).toBe("supatype-richtext-chrome")
    expect(chrome.host.hasAttribute("data-su-richtext-chrome")).toBe(true)
    expect(chrome.host.shadowRoot?.querySelector("style")?.textContent).toContain(":host")
    expect(chrome.host.shadowRoot?.contains(chrome.container)).toBe(true)
    chrome.destroy()
    expect(document.querySelector("supatype-richtext-chrome")).toBeNull()
  })
})

describe("installPageTheme", () => {
  it("adds the page rules once however many mounts use them, and removes them after the last", () => {
    const first = installPageTheme()
    const second = installPageTheme()
    expect(document.head.querySelectorAll("style[data-supatype-richtext-theme]")).toHaveLength(1)
    expect(document.head.textContent).toBe(PAGE_THEME_CSS)
    first()
    first()
    expect(document.head.querySelectorAll("style")).toHaveLength(1)
    second()
    expect(document.head.querySelectorAll("style")).toHaveLength(0)
  })
})

describe("swapAssets", () => {
  it("points a stored image at its signed address, and a renewed one at the new address", async () => {
    document.body.innerHTML = '<div id="r"><img src="/storage/a.png"><img src="https://other.test/b.png"></div>'
    const root = document.getElementById("r")
    if (root === null) throw new Error("no root")
    const ctx = fakeContext()
    ctx.pushAssets({ "/storage/a.png": "https://signed.test/a?t=1" })
    const stop = swapAssets(root, ctx)
    const [stored, other] = root.querySelectorAll("img")
    expect(stored?.getAttribute("src")).toBe("https://signed.test/a?t=1")
    expect(other?.getAttribute("src")).toBe("https://other.test/b.png")
    ctx.pushAssets({ "/storage/a.png": "https://signed.test/a?t=2" })
    expect(stored?.getAttribute("src")).toBe("https://signed.test/a?t=2")
    root.insertAdjacentHTML("beforeend", '<img src="/storage/a.png">')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(root.lastElementChild?.getAttribute("src")).toBe("https://signed.test/a?t=2")
    stop()
  })
})

describe("fieldLocation", () => {
  it("is the field for a top-level mount, and the block path and sub-field inside a block", () => {
    document.body.innerHTML = `
      <div data-supatype-richtext data-supatype-field="body" id="top"></div>
      <main data-supatype-blocks="sections"><section data-supatype-block="2"><div data-supatype-richtext data-supatype-field="text" id="in"></div></section></main>
      <div data-supatype-richtext id="bare"></div>`
    expect(fieldLocation(document.getElementById("top") ?? document.body)).toEqual({ field: "body" })
    expect(fieldLocation(document.getElementById("in") ?? document.body)).toEqual({ field: "sections", path: [{ field: "sections", index: 2 }], sub: "text" })
    expect(fieldLocation(document.getElementById("bare") ?? document.body)).toBeNull()
  })
})
