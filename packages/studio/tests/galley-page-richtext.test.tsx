// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import React, { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { SupatypeError, type SupatypeClient } from "@supatype/client"
import { assetUrlsMessage, blockSelectMessage, fieldInputMessage, insertAtMessage, livePreviewMessage, readyMessage } from "@supatype/client/bindings"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { RENEW_MS } from "../src/hooks/useAssetUrls.js"
import { PageWithSidebar } from "./support-galley-page.js"
import { button, rootChildrenOf, testClient, testField, testModel } from "./support.js"

/** Page mode edits rich text and text on the page: typing, selecting a block node, the plus, and private images. */

const PAGE = "https://app.example.com"
const CALLOUT = { name: "callout", label: "Callout", icon: "megaphone", fields: [testField({ name: "text", label: "Text" })] }
const ARTICLE = testField({ name: "article", label: "Article", widget: "richtext", options: { blockTypes: [CALLOUT] } })
const TITLE = testField({ name: "title", label: "Title" })
const HERO = testField({ name: "hero", label: "Hero", widget: "image" })
const NOTE = { name: "note", label: "Note", fields: [testField({ name: "body", label: "Body", widget: "richtext" })] }
const SECTIONS = testField({ name: "sections", label: "Sections", widget: "blocks", options: { blockTypes: [NOTE] } })
const paragraph = { type: "paragraph", version: 1, children: [] }
const callout = { type: "supatype-block", version: 1, block: { type: "callout", data: { text: "Note" } } }
const documentOf = (...children: unknown[]): Record<string, unknown> => ({ root: { type: "root", version: 1, children } })
const SIGNED = "http://localhost:8000/storage/v1/object/sign/private/a.png?token=t"

let root: Root | null = null
let post: MockInstance<Window["postMessage"]>
let current: Record<string, unknown> = {}
let client: SupatypeClient
type Signer = ReturnType<SupatypeClient["storage"]["from"]>["createSignedUrls"]
let signing: ReturnType<typeof vi.fn<Signer>>

function Harness({ canWrite, initial }: { canWrite: boolean; initial: Record<string, unknown> }): React.ReactElement {
  const [values, setValues] = useState(initial)
  current = values
  const onChange = (name: string, value: unknown): void => { setValues((prev) => ({ ...prev, [name]: value })) }
  return (
    <AdminClientContext.Provider value={client}>
      <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => undefined, locales: [{ code: "en", label: "English" }], defaultLocale: "en" }}>
        <PageWithSidebar
          previewUrl={`${PAGE}/home`}
          model={testModel({ name: "Page", label: "Page" })}
          canWrite={canWrite}
          form={{ fields: [TITLE, ARTICLE, HERO, SECTIONS], values, onChange, keyColumns: ["id"], currentLocale: "en", defaultLocale: "en", recordSyncKey: "r1", slugFollowSource: false }}
        />
      </LocaleContext.Provider>
    </AdminClientContext.Provider>
  )
}

function render(over: { canWrite?: boolean; initial?: Record<string, unknown> } = {}): void {
  act(() => { root?.render(<Harness canWrite={over.canWrite ?? true} initial={over.initial ?? { title: "Home", article: documentOf(paragraph, callout) }} />) })
}

function arrive(data: unknown): void {
  const event = Object.assign(new Event("message"), { data, origin: PAGE, source: window })
  act(() => { window.dispatchEvent(event) })
}

const sent = (): unknown[] => post.mock.calls.map((call): unknown => call[0])
const childCount = (): number => rootChildrenOf(current["article"]).length

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
  vi.spyOn(HTMLIFrameElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 800, 600))
  client = testClient({ url: "http://localhost:8000", token: "t" })
  vi.spyOn(client.storage, "listBuckets").mockResolvedValue({ data: [bucket("private", false), bucket("public", true)], error: null })
  signing = vi.fn<Signer>(() => Promise.resolve({ data: [{ path: "a.png", signedUrl: SIGNED, error: null }], error: null }))
  const from = client.storage.from.bind(client.storage)
  vi.spyOn(client.storage, "from").mockImplementation((name: string) => {
    const files = from(name)
    vi.spyOn(files, "getPublicUrl").mockImplementation((path: string) => ({ data: { publicUrl: `${PAGE}/${name}/${path}` } }))
    vi.spyOn(files, "createSignedUrls").mockImplementation(signing)
    // The image field previews by downloading; a refusal leaves it on the public address.
    vi.spyOn(files, "download").mockResolvedValue({ data: null, error: new SupatypeError({ message: "refused" }) })
    return files
  })
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function bucket(name: string, isPublic: boolean): { id: string; name: string; public: boolean; file_size_limit: null; allowed_mime_types: null; created_at: string; updated_at: string } {
  return { id: name, name, public: isPublic, file_size_limit: null, allowed_mime_types: null, created_at: "", updated_at: "" }
}

describe("typing on the page", () => {
  it("writes a string through the form and sends the new values back to the page", () => {
    render()
    arrive(readyMessage(["live", "blocks"]))
    post.mockClear()
    arrive(fieldInputMessage("title", "Away"))
    expect(current["title"]).toBe("Away")
    expect(sent()).toContainEqual(livePreviewMessage("Page", current, { locale: "en", defaultLocale: "en" }))
    expect(sent().at(-1)).toMatchObject({ data: { title: "Away" } })
  })

  it("writes a rich text document, and refuses a bad one", () => {
    render()
    const next = documentOf(paragraph)
    arrive(fieldInputMessage("article", { root: { type: "paragraph" } }))
    expect(childCount()).toBe(2)
    arrive(fieldInputMessage("article", next))
    expect(current["article"]).toEqual(next)
  })

  it("refuses a reader's typing", () => {
    render({ canWrite: false })
    arrive(fieldInputMessage("title", "Away"))
    expect(current["title"]).toBe("Home")
  })

  it("keeps the selected block while text is typed", () => {
    render()
    arrive(blockSelectMessage("article", [{ field: "article", node: 1 }]))
    arrive(fieldInputMessage("title", "Away"))
    expect(document.querySelector('[aria-label="Record metadata"] #field-text')).not.toBeNull()
  })
})

describe("the rich text editor in the Block tab", () => {
  const editor = (): HTMLElement | null => document.querySelector<HTMLElement>('[aria-label="Record metadata"] [contenteditable]')
  const words = (text: string): Record<string, unknown> =>
    documentOf({ type: "paragraph", version: 1, children: [{ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 }] })
  /** The editor loads on its own time and is made again when its text is replaced, so it is waited for. */
  const reads = (text: string): Promise<void> => vi.waitFor(async () => {
    await act(async () => { await Promise.resolve() })
    expect(editor()?.textContent).toBe(text)
  }, { timeout: 10_000 })

  it("shows what the page typed into the selected block, so its next edit does not put the old text back", async () => {
    render({ initial: { title: "Home", sections: [{ type: "note", data: { body: words("Before") } }] } })
    arrive(blockSelectMessage("sections", [{ field: "sections", index: 0 }]))
    await reads("Before")
    arrive(fieldInputMessage("sections", words("Typed on the page"), { path: [{ field: "sections", index: 0 }], sub: "body" }))
    await reads("Typed on the page")
  }, 25_000)
})

describe("a block node selected on the page", () => {
  it("opens the block's fields in the sidebar and writes edits into the document", () => {
    render()
    arrive(blockSelectMessage("article", [{ field: "article", node: 1 }]))
    const input = document.querySelector<HTMLInputElement>('[aria-label="Record metadata"] #field-text')
    expect(input?.value).toBe("Note")
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Changed")
      input?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(JSON.stringify(current["article"])).toContain("Changed")
    expect(childCount()).toBe(2)
  })
})

describe("the plus on the page", () => {
  const plus = (): void => arrive(insertAtMessage("article", [{ field: "article", node: 1 }], 30, 20))
  const picker = (): HTMLElement | null => document.querySelector<HTMLElement>('[aria-label="Add block"]')

  it("opens the picker at the frame's rect plus the point, listing the field's block types", () => {
    render()
    plus()
    expect(picker()?.style.left).toBe("130px")
    expect(picker()?.style.top).toBe("70px")
    expect(Array.from(picker()?.querySelectorAll("button") ?? []).map((b) => b.textContent)).toEqual(["Callout"])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
  })

  it("inserts the chosen block at that position and sends the new document to the page", () => {
    render()
    plus()
    post.mockClear()
    act(() => { button(document.body, "Callout").click() })
    expect(childCount()).toBe(3)
    expect(rootChildrenOf(current["article"])[1]).toMatchObject({ type: "supatype-block" })
    expect(picker()).toBeNull()
    expect(sent().at(-1)).toHaveProperty("data", current)
  })

  it("closes on Escape and on a press outside, and on nothing inside", () => {
    render()
    plus()
    act(() => { picker()?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    expect(picker()).not.toBeNull()
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })) })
    expect(picker()).toBeNull()
    plus()
    act(() => { document.querySelector('[data-ui="picker-backdrop"]')?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    expect(picker()).toBeNull()
    expect(childCount()).toBe(2)
  })

  it("stays on screen when the point is near the edge", () => {
    render()
    arrive(insertAtMessage("article", [{ field: "article", node: 0 }], 5000, 5000))
    expect(Number.parseInt(picker()?.style.left ?? "9999", 10)).toBeLessThan(window.innerWidth)
    expect(Number.parseInt(picker()?.style.top ?? "9999", 10)).toBeLessThan(window.innerHeight)
  })

  it("offers nothing to a reader", () => {
    render({ canWrite: false })
    plus()
    expect(picker()).toBeNull()
  })
})

describe("private images while editing", () => {
  const inline = { type: "image", src: `${PAGE}/private/a.png`, bucket: "private", path: "a.png" }
  const publicOne = { type: "image", src: `${PAGE}/public/b.png`, bucket: "public", path: "b.png" }
  const initial = { title: "Home", article: documentOf(paragraph, inline, publicOne), hero: { bucket: "private", path: "a.png" } }

  async function settle(): Promise<void> { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }) }

  it("signs the private ones, sends them to the page keyed by saved address, and never saves them", async () => {
    render({ initial })
    arrive(readyMessage(["live"]))
    await settle()
    expect(signing).toHaveBeenCalledWith(["a.png"], 3600)
    expect(sent()).toContainEqual(assetUrlsMessage({ [`${PAGE}/private/a.png`]: SIGNED }))
    expect(JSON.stringify(current)).not.toContain("token=")
  })

  it("keys an image field by its public address on the gateway, never by Studio's own proxy", async () => {
    client = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
    vi.spyOn(client.storage, "listBuckets").mockResolvedValue({ data: [bucket("private", false)], error: null })
    const from = client.storage.from.bind(client.storage)
    vi.spyOn(client.storage, "from").mockImplementation((name: string) => {
      const files = from(name)
      vi.spyOn(files, "createSignedUrls").mockImplementation(signing)
      vi.spyOn(files, "download").mockResolvedValue({ data: null, error: new SupatypeError({ message: "refused" }) })
      return files
    })
    render({ initial: { title: "Home", article: documentOf(paragraph), hero: { bucket: "private", path: "a.png" } } })
    arrive(readyMessage(["live"]))
    await settle()
    expect(sent()).toContainEqual(assetUrlsMessage({ "http://localhost:8000/storage/v1/object/public/private/a.png": SIGNED }))
  })

  it("renews them before the hour is out", async () => {
    vi.useFakeTimers()
    render({ initial })
    arrive(readyMessage(["live"]))
    await settle()
    signing.mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_MS) })
    expect(signing).toHaveBeenCalledTimes(1)
  })

  it("lists the buckets once, not on every keystroke", async () => {
    render({ initial })
    arrive(readyMessage(["live"]))
    await settle()
    for (const title of ["a", "ab", "abc"]) {
      arrive(fieldInputMessage("title", title))
      await settle()
    }
    expect(client.storage.listBuckets).toHaveBeenCalledTimes(1)
    expect(signing).toHaveBeenCalledTimes(1)
  })

  it("sends nothing when no image is in a private bucket", async () => {
    render()
    arrive(readyMessage(["live"]))
    await settle()
    expect(signing).not.toHaveBeenCalled()
    expect(sent()).not.toContainEqual(expect.objectContaining({ type: "supatype:asset-urls" }))
  })
})
