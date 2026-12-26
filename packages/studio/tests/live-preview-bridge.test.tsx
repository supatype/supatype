// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { blockPathOf, blockSelectMessage, livePreviewMessage, localeMessage, readyMessage } from "@supatype/client/bindings"
import { LivePreviewPane } from "../src/components/LivePreviewPane.js"
import { testModel } from "./support.js"

/**
 * Studio's half of the bridge: the pane answers the page's `ready` with the current values, only
 * believes the frame it created, and tells the page when the editing language changes.
 */

const PAGE = "https://app.example.com"
const EN = { locale: "en", defaultLocale: "en" }
const DE = { locale: "de", defaultLocale: "en" }

let root: Root | null = null
let post: MockInstance<Window["postMessage"]>
// Any other window than the pane's own frame.
const stranger = new EventTarget()

function pane(values: Record<string, unknown>, locale = EN): React.ReactElement {
  return (
    <LivePreviewPane
      previewUrl={`${PAGE}/blog/hello`}
      values={values}
      model={testModel({ name: "Post" })}
      locale={locale}
      awaitingFirstSave={false}
    />
  )
}

function render(element: React.ReactElement): void {
  act(() => {
    root?.render(element)
  })
}

/** A `message` event as a browser delivers one. */
function arrive(data: unknown, origin: string, source: unknown): void {
  const event = Object.assign(new Event("message"), { data, origin, source })
  act(() => {
    window.dispatchEvent(event)
  })
}

/** What was posted to the frame, without the target origin. */
function sent(): unknown[] {
  return post.mock.calls.map((call): unknown => call[0])
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  // The pane's iframe, standing in for a loaded frame: jsdom fetches nothing, so its own window
  // would not be the one the test can watch.
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("the ready handshake", () => {
  it("answers the page's ready with the current values and language", () => {
    render(pane({ title: "Draft" }))
    post.mockClear()
    arrive(readyMessage(["live"]), PAGE, window)
    expect(sent()).toEqual([livePreviewMessage("Post", { title: "Draft" }, EN)])
    expect(post.mock.calls[0]?.[1]).toBe(PAGE)
  })

  it("answers with the values as they are now, not as they were when the pane mounted", () => {
    render(pane({ title: "One" }))
    render(pane({ title: "Two" }))
    post.mockClear()
    arrive(readyMessage(), PAGE, window)
    expect(sent()).toEqual([livePreviewMessage("Post", { title: "Two" }, EN)])
  })

  it("answers every ready, so a frame that navigates gets its data again", () => {
    render(pane({ title: "Draft" }))
    post.mockClear()
    arrive(readyMessage(), PAGE, window)
    arrive(readyMessage(), PAGE, window)
    expect(sent()).toHaveLength(2)
  })

  it("ignores a ready from another window", () => {
    render(pane({ title: "Draft" }))
    post.mockClear()
    arrive(readyMessage(), PAGE, stranger)
    arrive(readyMessage(), PAGE, null)
    expect(sent()).toEqual([])
  })

  it("ignores a ready from the right window at another origin", () => {
    render(pane({ title: "Draft" }))
    post.mockClear()
    arrive(readyMessage(), "https://attacker.example", window)
    expect(sent()).toEqual([])
  })

  it("ignores anything from the frame that is not a ready", () => {
    render(pane({ title: "Draft" }))
    post.mockClear()
    arrive(blockSelectMessage("body", blockPathOf("body", 0)), PAGE, window)
    arrive({ type: "supatype:ready", v: 7, features: [] }, PAGE, window)
    arrive("ready", PAGE, window)
    expect(sent()).toEqual([])
  })

  it("stops listening when the pane closes", () => {
    render(pane({ title: "Draft" }))
    act(() => root?.render(<div />))
    post.mockClear()
    arrive(readyMessage(), PAGE, window)
    expect(sent()).toEqual([])
  })
})

describe("the editing language", () => {
  it("sends the language with the values", () => {
    render(pane({ title: { en: "Hi", de: "Hallo" } }, DE))
    expect(sent().at(-1)).toMatchObject({ type: "supatype:live-preview", locale: "de", defaultLocale: "en" })
  })

  it("sends locale, then a fresh live preview, when the language changes", () => {
    const values = { title: { en: "Hi", de: "Hallo" } }
    render(pane(values, EN))
    post.mockClear()
    render(pane(values, DE))
    expect(sent()).toEqual([localeMessage("de", "en"), livePreviewMessage("Post", values, DE)])
  })

  it("sends no locale message when only the values change", () => {
    render(pane({ title: "One" }))
    post.mockClear()
    render(pane({ title: "Two" }))
    expect(sent()).toEqual([livePreviewMessage("Post", { title: "Two" }, EN)])
  })
})
