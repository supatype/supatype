// @vitest-environment jsdom
import React, { act, useRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { editMessage, insertAtMessage, livePreviewMessage } from "@supatype/client/bindings"
import { useCanvasBridge, type CanvasBridge } from "../src/hooks/useCanvasBridge.js"
import { testField } from "./support.js"

/** The block picker opens where the page asked, in a frame a host draws smaller than life. */

const VALUES = { body: [] }
const BODY = testField({ name: "body", widget: "blocks", options: { blockTypes: [{ name: "hero", label: "Hero", fields: [] }] } })
let bridge: CanvasBridge

function Probe({ editing }: { editing?: { model: string; id: string } }): React.ReactElement {
  const ref = useRef<HTMLIFrameElement>(null)
  bridge = useCanvasBridge({
    frame: { ref, previewUrl: "https://app.example.com/" },
    record: { modelName: "page", values: VALUES, locale: { locale: "en", defaultLocale: "en" }, onChange: () => undefined },
    fields: [BODY],
    canWrite: true,
    editing,
  })
  return <iframe ref={ref} title="page" />
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe("a frame drawn at half size", () => {
  it("places the page's point by the size the frame is drawn at", () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1000)
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 500, 400))
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    act(() => { root.render(<Probe />) })
    const data = insertAtMessage("body", [{ field: "body", index: 0 }], 200, 80)
    act(() => { window.dispatchEvent(Object.assign(new Event("message"), { data, origin: "https://app.example.com", source: window })) })
    expect(bridge.pendingAdd?.anchor).toEqual({ x: 200, y: 90 })
    act(() => { root.unmount() })
  })
})

describe("one record of a page", () => {
  it("is sent its values with its id, and only then turned to editing", () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
    const container = document.createElement("div")
    document.body.append(container)
    const root = createRoot(container)
    act(() => { root.render(<Probe editing={{ model: "page", id: "p1" }} />) })
    expect(post.mock.calls.map((call): unknown => call[0])).toEqual([
      livePreviewMessage("page", { body: [], id: "p1" }, { locale: "en", defaultLocale: "en" }),
      editMessage(true, { model: "page", id: "p1" }),
    ])
    act(() => { root.unmount() })
  })
})
