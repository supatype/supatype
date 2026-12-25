// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { assetUrlsMessage, editMessage } from "@supatype/client/bindings"
import { swapAssets } from "../src/assets.js"
import { createBridge } from "../src/bridge.js"
import { STUDIO, deliver, el, frameThisPage, unframeThisPage } from "./helpers.js"

/** Private images show while editing: a stored address is swapped for Studio's signed one, and put back after. */

const STORED = "https://api.example.com/storage/v1/object/public/private/a.png"
const SIGNED = "https://api.example.com/storage/v1/object/sign/private/a.png?token=1"
const RENEWED = "https://api.example.com/storage/v1/object/sign/private/a.png?token=2"

const src = (): string | null => el("#photo").getAttribute("src")
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const render = (): void => { document.body.innerHTML = `<main><img id="photo" src="${STORED}"></main>` }

function source(urls: Map<string, string>) {
  const listeners = new Set<() => void>()
  return {
    urls,
    context: { assetUrls: () => urls, onAssetUrls: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb) } },
    change: (next: string) => { urls.set(STORED, next); for (const cb of listeners) cb() },
  }
}

afterEach(() => { document.body.replaceChildren() })

describe("swapAssets", () => {
  it("swaps a stored address for the signed one, renews it, and puts the stored one back on stop", async () => {
    render()
    const given = source(new Map([[STORED, SIGNED]]))
    const stop = swapAssets(document.body, given.context)
    expect(src()).toBe(SIGNED)
    given.change(RENEWED)
    expect(src()).toBe(RENEWED)
    stop()
    expect(src()).toBe(STORED)
    expect(el("#photo").getAttributeNames()).toEqual(["id", "src"])
  })

  it("leaves an address the site has since changed as the site set it", async () => {
    render()
    const stop = swapAssets(document.body, source(new Map([[STORED, SIGNED]])).context)
    el("#photo").setAttribute("src", "/other.png")
    await settle()
    expect(src()).toBe("/other.png")
    stop()
    expect(src()).toBe("/other.png")
  })
})

describe("the bridge", () => {
  it("swaps the page's images for Studio's signed links while editing only", async () => {
    const framed = frameThisPage()
    render()
    const bridge = createBridge({ studioOrigin: STUDIO })
    deliver(assetUrlsMessage({ [STORED]: SIGNED }), framed.studio)
    expect(src()).toBe(STORED)
    deliver(editMessage(true), framed.studio)
    expect(src()).toBe(SIGNED)
    deliver(assetUrlsMessage({ [STORED]: RENEWED }), framed.studio)
    expect(src()).toBe(RENEWED)
    deliver(editMessage(false), framed.studio)
    expect(src()).toBe(STORED)
    bridge.destroy()
    unframeThisPage()
  })
})
