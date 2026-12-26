/**
 * The page's half of the bridge protocol: it announces itself when it loads, so Studio does not
 * wait for a keystroke to send data, and it reports the language the editor is working in.
 */

import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestRenderer } from "react-test-renderer"
import { createClient } from "@supatype/client"
import { livePreviewMessage, localeMessage } from "@supatype/client/bindings"
import { SupatypeProvider } from "../src/context.js"
import { localized } from "../src/localized.js"
import { studioUrlsKey, trustedStudioOrigins } from "../src/live-preview-message.js"
import { useLivePreview, type UseLivePreviewOptions, type UseLivePreviewResult } from "../src/useLivePreview.js"

interface Post {
  title: string
}

const API_URL = "http://localhost:18473"
const postMessage = vi.fn<(message: unknown, origin: string) => void>()
const studioWindow = Object.assign(new EventTarget(), { postMessage })

let renderer: ReactTestRenderer | null = null
let latest: UseLivePreviewResult<Post> | null = null

function Probe({ opts }: { opts: UseLivePreviewOptions<Post> }): null {
  latest = useLivePreview(opts)
  return null
}

function mount(opts: UseLivePreviewOptions<Post>, url = API_URL): void {
  const client = createClient({ url, anonKey: "anon" })
  act(() => {
    renderer = create(
      <SupatypeProvider client={client}>
        <Probe opts={opts} />
      </SupatypeProvider>,
    )
  })
}

function deliver(origin: string, data: unknown, source: EventTarget = studioWindow): void {
  const event = Object.assign(new Event("message"), { origin, source, data })
  act(() => {
    window.dispatchEvent(event)
  })
}

function frame(parent: unknown): void {
  const stub = Object.assign(new EventTarget(), { parent })
  // A page that is not framed is its own parent.
  if (parent === "self") stub.parent = stub
  vi.stubGlobal("window", stub)
}

const initialData: Post = { title: "Saved" }

beforeEach(() => {
  postMessage.mockClear()
  frame(studioWindow)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
  latest = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("the ready handshake", () => {
  it("tells Studio the page has loaded, at Studio's origin, when framed", () => {
    mount({ initialData, model: "post" })
    expect(postMessage).toHaveBeenCalledWith({ type: "supatype:ready", v: 1, features: ["live"] }, API_URL)
  })

  it("sends nothing when the page is not framed", () => {
    frame("self")
    mount({ initialData, model: "post" })
    expect(postMessage).not.toHaveBeenCalled()
  })

  it("sends nothing when no Studio origin is known", () => {
    act(() => {
      renderer = create(<Probe opts={{ initialData }} />)
    })
    expect(postMessage).not.toHaveBeenCalled()
  })

  it("never posts to the wildcard origin", () => {
    mount({ initialData, model: "post" })
    expect(postMessage.mock.calls.every(([, origin]) => origin !== "*")).toBe(true)
  })
})

describe("locale in the hook result", () => {
  it("exposes the language a live preview message carries", () => {
    mount({ initialData, model: "post" })
    deliver(API_URL, livePreviewMessage("post", { title: "Hallo" }, { locale: "de", defaultLocale: "en" }))
    expect(latest).toMatchObject({ isPreview: true, locale: "de", defaultLocale: "en" })
  })

  it("is null from an older Studio that sends no locale", () => {
    mount({ initialData, model: "post" })
    deliver(API_URL, { type: "supatype:live-preview", model: "post", data: { title: "x" } })
    expect(latest).toMatchObject({ isPreview: true, locale: null, defaultLocale: null })
  })

  it("follows a locale message without touching the data", () => {
    mount({ initialData, model: "post" })
    deliver(API_URL, livePreviewMessage("post", { title: "Hi" }, { locale: "en", defaultLocale: "en" }))
    deliver(API_URL, localeMessage("fr", "en"))
    expect(latest).toMatchObject({ data: { title: "Hi" }, locale: "fr", defaultLocale: "en" })
  })

  it("ignores a locale message from an untrusted origin or window", () => {
    mount({ initialData, model: "post" })
    deliver("https://attacker.example", localeMessage("fr", "en"))
    deliver(API_URL, localeMessage("fr", "en"), new EventTarget())
    expect(latest).toMatchObject({ locale: null })
  })
})

describe("Cloud's Studio is trusted by default", () => {
  const cloud = "https://abc123.supatype.io"

  it("accepts studio.supatype.com for a Cloud project", () => {
    mount({ initialData, model: "post" }, cloud)
    deliver("https://studio.supatype.com", livePreviewMessage("post", { title: "Edited" }))
    expect(latest?.isPreview).toBe(true)
  })

  it("announces itself to both origins", () => {
    mount({ initialData, model: "post" }, cloud)
    const origins = postMessage.mock.calls.map(([, origin]) => origin)
    expect(origins).toEqual([cloud, "https://studio.supatype.com"])
  })

  it("does not trust it for any other project", () => {
    expect([...trustedStudioOrigins(studioUrlsKey(undefined, "https://app.example.com"))]).toEqual([
      "https://app.example.com",
    ])
    expect([...trustedStudioOrigins(studioUrlsKey(undefined, "http://abc.supatype.io"))]).not.toContain(
      "https://studio.supatype.com",
    )
    expect([...trustedStudioOrigins(studioUrlsKey(undefined, "https://supatype.io.evil.com"))]).not.toContain(
      "https://studio.supatype.com",
    )
  })

  it("lets explicit origins replace the default", () => {
    mount({ initialData, model: "post", studioOrigin: "https://studio.example.com" }, cloud)
    deliver("https://studio.supatype.com", livePreviewMessage("post", { title: "Edited" }))
    expect(latest?.isPreview).toBe(false)
  })
})

describe("localized", () => {
  it("picks the current language", () => {
    expect(localized({ en: "Hello", de: "Hallo" }, "de", "en")).toBe("Hallo")
  })

  it("falls back to the default language", () => {
    expect(localized({ en: "Hello" }, "de", "en")).toBe("Hello")
  })

  it("treats empty text as missing", () => {
    expect(localized({ en: "Hello", de: "" }, "de", "en")).toBe("Hello")
  })

  it("is undefined when neither language has a value, or there is no map", () => {
    expect(localized({ fr: "Salut" }, "de", "en")).toBeUndefined()
    expect(localized(null, "de", "en")).toBeUndefined()
    expect(localized(undefined, null, null)).toBeUndefined()
  })

  it("uses only the default when the current language is not known", () => {
    expect(localized({ en: "Hello", de: "Hallo" }, null, "en")).toBe("Hello")
  })

  it("does not read inherited keys", () => {
    expect(localized({}, "constructor", "toString")).toBeUndefined()
  })
})
