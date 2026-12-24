// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import React, { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  blockAddMessage,
  blockDeleteMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockSelectMessage,
  editMessage,
  livePreviewMessage,
  readyMessage,
  selectMessage,
} from "@supatype/client/bindings"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { blockEntriesOf } from "../src/lib/block-ops.js"
import { readOnlyUnless } from "../src/lib/edit-field-layout.js"
import { PageWithSidebar } from "./support-galley-page.js"
import { button, findButton, testClient, testField, testModel } from "./support.js"
import { NESTED_BODY, nestedValue, np, paneTexts } from "./support-nested-blocks.js"

/**
 * Page mode's Studio end: the frame's messages become changes to the form's values through its
 * own change handler, and nothing the frame did not send from its own window and origin counts.
 */

/** Spelled out, not read from the code under test: the wait is part of what is promised. */
const THREE_SECONDS = 3000
const PAGE = "https://app.example.com"
const stranger = new EventTarget()
const TITLE = testField({ name: "title", label: "Title" })
const BLOCK_TYPES = [
  { name: "hero", label: "Hero", icon: "megaphone", fields: [testField({ name: "heading", label: "Heading" })] },
  { name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] },
]
const BODY = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
const hero = { type: "hero", data: { heading: "Welcome" } }
const prose = { type: "prose", data: { text: "Hello" } }
const grid = { type: "hero", data: { heading: "Third" } }

let root: Root | null = null
let post: MockInstance<Window["postMessage"]>
let current: Record<string, unknown> = {}
let changes: Array<[string, unknown]> = []

interface Setup {
  values?: Record<string, unknown>
  canWrite?: boolean
  locale?: string
  previewUrl?: string
  field?: typeof BODY
}

function Harness({ setup }: { setup: Setup }): React.ReactElement {
  const [values, setValues] = useState<Record<string, unknown>>(setup.values ?? { title: "Home", body: [hero, prose, grid] })
  current = values
  const onChange = (name: string, value: unknown): void => {
    changes.push([name, value])
    setValues((prev) => ({ ...prev, [name]: value }))
  }
  return (
    <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
     <LocaleContext.Provider value={{ currentLocale: setup.locale ?? "en", setLocale: () => undefined, locales: [{ code: "en", label: "English" }, { code: "de", label: "Deutsch" }], defaultLocale: "en" }}>
      <PageWithSidebar
        previewUrl={setup.previewUrl ?? `${PAGE}/home`}
        model={testModel({ name: "Page", label: "Page" })}
        canWrite={setup.canWrite ?? true}
        form={{
          fields: readOnlyUnless(setup.canWrite ?? true, [TITLE, setup.field ?? BODY]),
          values,
          onChange,
          keyColumns: ["id"],
          currentLocale: setup.locale ?? "en",
          defaultLocale: "en",
          recordSyncKey: "r1",
          slugFollowSource: false,
        }}
      />
     </LocaleContext.Provider>
    </AdminClientContext.Provider>
  )
}

function render(setup: Setup = {}): void {
  act(() => { root?.render(<Harness setup={setup} />) })
}

function arrive(data: unknown, origin = PAGE, source: unknown = window): void {
  const event = Object.assign(new Event("message"), { data, origin, source })
  act(() => { window.dispatchEvent(event) })
}

function sent(): unknown[] {
  return post.mock.calls.map((call): unknown => call[0])
}

/** The record's title input while the Record tab is showing, else null: the tab is hidden, not unmounted, behind the Block tab. */
const shownTitle = (): Element | null => panel().querySelector(":scope > div:not(.hidden) #field-title")

/** Each block of the form's body as `type:text`, in order. */
function bodyTypes(): string[] {
  return blockEntriesOf(current["body"]).map((b) => `${b.type}:${String(b.data["heading"] ?? b.data["text"] ?? "")}`)
}

/** The record sidebar, where the selected block's fields and the record's own fields are drawn. */
const panel = (): HTMLElement => document.querySelector<HTMLElement>('[aria-label="Record metadata"]')!

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  changes = []
  post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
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

describe("the ready handshake", () => {
  it("sends the record, then turns the page's edit chrome on", () => {
    render()
    post.mockClear()
    arrive(readyMessage(["live", "blocks"]))
    expect(sent()).toEqual([livePreviewMessage("Page", current, { locale: "en", defaultLocale: "en" }), editMessage(true)])
    expect(post.mock.calls[1]?.[1]).toBe(PAGE)
  })

  it("never turns edit on for a reader", () => {
    render({ canWrite: false })
    post.mockClear()
    arrive(readyMessage())
    expect(sent()).toEqual([livePreviewMessage("Page", current, { locale: "en", defaultLocale: "en" })])
  })

  it("turns it on again when the frame navigates and says ready again", () => {
    render()
    arrive(readyMessage())
    post.mockClear()
    arrive(readyMessage())
    expect(sent()).toContainEqual(editMessage(true))
  })
})

describe("selecting", () => {
  it("shows the clicked block's fields in the panel and tells the page", () => {
    render()
    arrive(readyMessage())
    post.mockClear()
    arrive(blockSelectMessage("body", np(1)))
    expect(panel().querySelector("h3")?.textContent).toBe("Prose")
    expect(panel().querySelector<HTMLInputElement>("#field-text")?.value).toBe("Hello")
    expect(shownTitle()).toBeNull()
    expect(sent()).toContainEqual(selectMessage("body", np(1)))
  })

  it("edits the selected block through the form's change handler", () => {
    render()
    arrive(blockSelectMessage("body", np(1)))
    const input = panel().querySelector<HTMLInputElement>("#field-text")!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Changed")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(bodyTypes()).toEqual(["hero:Welcome", "prose:Changed", "hero:Third"])
    expect(changes.at(-1)?.[0]).toBe("body")
  })

  it("shows a nested block's fields and edits them through the form, at depth 3", () => {
    render({ values: { title: "Home", body: nestedValue() }, field: NESTED_BODY })
    arrive(readyMessage())
    arrive(blockSelectMessage("body", np(1, 1, 1)))
    expect(sent()).toContainEqual(selectMessage("body", np(1, 1, 1)))
    const input = panel().querySelector<HTMLInputElement>("#field-text")!
    expect(input.value).toBe("two")
    expect(panel().textContent).toContain("Level 3")
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Changed")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(paneTexts(current["body"])).toEqual(["one", "Changed"])
  })

  it("moves a nested block within its list and refuses a move to another list", () => {
    render({ values: { title: "Home", body: nestedValue() }, field: NESTED_BODY })
    arrive(blockMoveMessage("body", np(1, 1, 1), np(1, 1, 0)))
    expect(paneTexts(current["body"])).toEqual(["two", "one"])
    const before = changes.length
    arrive(blockMoveMessage("body", np(1, 1, 0), np(0)))
    expect(changes).toHaveLength(before)
  })

  it("closing the block goes back to the record's other fields, and tells the page nothing is selected", () => {
    render()
    arrive(readyMessage())
    arrive(blockSelectMessage("body", np(0)))
    post.mockClear()
    act(() => { button(panel(), "Close block settings").click() })
    expect(shownTitle()).not.toBeNull()
    expect(sent()).toContainEqual(selectMessage("body", null))
  })

  it("shows only the non-block fields while nothing is selected", () => {
    render()
    expect(shownTitle()).not.toBeNull()
    expect(panel().textContent).not.toContain("Add block")
  })
})

describe("the block inspector", () => {
  const tabs = (): string[] => Array.from(panel().querySelectorAll('[role="tab"]')).map((t) => `${t.textContent}:${t.getAttribute("aria-selected")}`)

  it("shows the record's own fields, the title among them, on the Record tab while nothing is selected", () => {
    render()
    expect(tabs()).toEqual(["Record:true", "Block:false"])
    expect(shownTitle()).not.toBeNull()
    expect(panel().querySelector("#field-body")).toBeNull()
  })

  it("inspects the selected block: the Block tab opens, headed by the block's label", () => {
    render()
    arrive(blockSelectMessage("body", np(0)))
    expect(tabs()).toEqual(["Record:false", "Block:true"])
    expect(panel().querySelector("h3")?.textContent).toBe("Hero")
    expect(shownTitle()).toBeNull()
    act(() => { button(panel(), "Record").click() })
    expect(shownTitle()).not.toBeNull()
  })

  it("inspects a nested block with its depth", () => {
    render({ values: { title: "Home", body: nestedValue() }, field: NESTED_BODY })
    arrive(blockSelectMessage("body", np(1, 1, 1)))
    expect(panel().querySelector("[data-block-depth]")?.textContent).toBe("Level 3")
  })

  it("names the way down to the selected block under the page", () => {
    render({ values: { title: "Home", body: nestedValue() }, field: NESTED_BODY })
    arrive(blockSelectMessage("body", np(1, 1, 1)))
    const names = document.querySelector("[data-galley-path]")?.textContent?.split(" / ") ?? []
    expect(names).toHaveLength(5)
    expect(names.slice(0, 2)).toEqual(["Page", "body"])
    expect(names.slice(2).every((name) => name !== "")).toBe(true)
  })

  it("clears the inspector when the page deletes the selected block", () => {
    render()
    arrive(blockSelectMessage("body", np(0)))
    arrive(blockDeleteMessage("body", np(0)))
    expect(panel().querySelector("h3")).toBeNull()
    expect(tabs()).toEqual(["Record:true", "Block:false"])
  })

  it("clears it, and tells the page, when the sidebar closes the block", () => {
    render()
    arrive(readyMessage())
    arrive(blockSelectMessage("body", np(0)))
    post.mockClear()
    act(() => { button(panel(), "Close block settings").click() })
    expect(tabs()).toEqual(["Record:true", "Block:false"])
    expect(sent()).toContainEqual(selectMessage("body", null))
  })

  it("moves the inspector to another block picked on the page", () => {
    render()
    arrive(blockSelectMessage("body", np(0)))
    arrive(blockSelectMessage("body", np(1)))
    expect(panel().querySelector("h3")?.textContent).toBe("Prose")
  })
})

describe("changes from the page", () => {
  it("moves a block through the form and selects it where it landed", () => {
    render()
    arrive(blockMoveMessage("body", np(2), np(0)))
    expect(bodyTypes()).toEqual(["hero:Third", "hero:Welcome", "prose:Hello"])
    expect(panel().querySelector<HTMLInputElement>("#field-heading")?.value).toBe("Third")
  })

  it("duplicates a block", () => {
    render()
    arrive(blockDuplicateMessage("body", np(1)))
    expect(bodyTypes()).toEqual(["hero:Welcome", "prose:Hello", "prose:Hello", "hero:Third"])
  })

  it("deletes a block and leaves nothing selected", () => {
    render()
    arrive(blockSelectMessage("body", np(0)))
    arrive(blockDeleteMessage("body", np(0)))
    expect(bodyTypes()).toEqual(["prose:Hello", "hero:Third"])
    expect(panel().querySelector("#field-title")).not.toBeNull()
  })

  it("adds through the picker, at the position the page gave", () => {
    render()
    arrive(blockAddMessage("body", np(1)))
    const dialog = document.querySelector('[data-ui="dialog"]')!
    expect(dialog.getAttribute("aria-label")).toBe("Add block")
    expect(Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Hero", "Prose", "Cancel"])
    expect(changes).toEqual([])
    act(() => { button(document.body, "Prose").click() })
    expect(bodyTypes()).toEqual(["hero:Welcome", "prose:", "prose:Hello", "hero:Third"])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
    expect(panel().querySelector("#field-text")).not.toBeNull()
  })

  it("adds nothing when the picker is cancelled", () => {
    render()
    arrive(blockAddMessage("body", np(1)))
    act(() => { button(document.body, "Cancel").click() })
    expect(changes).toEqual([])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
  })
})

describe("whom Page mode believes", () => {
  it("ignores every message from another window, another origin or a malformed one", () => {
    render()
    arrive(blockMoveMessage("body", np(2), np(0)), PAGE, stranger)
    arrive(blockMoveMessage("body", np(2), np(0)), PAGE, null)
    arrive(blockMoveMessage("body", np(2), np(0)), "https://attacker.example", window)
    arrive({ type: "supatype:block-move", v: 1, field: "body", from: [{ field: "body", index: -1 }], to: np(0) })
    arrive(blockAddMessage("body", np(0)), "https://attacker.example", window)
    expect(changes).toEqual([])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
    post.mockClear()
    arrive(readyMessage(), "https://attacker.example", window)
    expect(sent()).toEqual([])
  })

  it("lets a reader select but refuses every write", () => {
    render({ canWrite: false })
    arrive(blockMoveMessage("body", np(2), np(0)))
    arrive(blockDuplicateMessage("body", np(0)))
    arrive(blockDeleteMessage("body", np(0)))
    arrive(blockAddMessage("body", np(0)))
    expect(changes).toEqual([])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
  })

  it("shows a reader the record's fields, read only", () => {
    render({ canWrite: false })
    arrive(readyMessage())
    expect(panel().querySelector<HTMLInputElement>("#field-title")?.readOnly).toBe(true)
    expect(findButton(panel(), "Delete Hero")).toBeUndefined()
  })
})

describe("a page with no bridge", () => {
  beforeEach(() => { vi.useFakeTimers() })

  it("says nothing before three seconds, then names the docs page and the header", () => {
    render()
    act(() => { vi.advanceTimersByTime(THREE_SECONDS - 1) })
    expect(document.body.textContent).not.toContain("frame-ancestors")
    act(() => { vi.advanceTimersByTime(1) })
    expect(document.body.textContent).toContain("frame-ancestors")
    expect(document.body.querySelector('a[href="https://supatype.com/docs/visual-editing.html"]')).not.toBeNull()
  })

  it("then points to Blocks, and keeps the record's other fields in the sidebar", () => {
    render()
    act(() => { vi.advanceTimersByTime(THREE_SECONDS) })
    expect(document.body.textContent).toContain("Switch to Blocks")
    expect(shownTitle()).not.toBeNull()
    expect(document.body.querySelectorAll("[data-block-frame]")).toHaveLength(0)
  })

  it("stays quiet when the page answers in time", () => {
    render()
    act(() => { vi.advanceTimersByTime(THREE_SECONDS - 100) })
    arrive(readyMessage())
    act(() => { vi.advanceTimersByTime(THREE_SECONDS * 2) })
    expect(document.body.textContent).not.toContain("frame-ancestors")
  })

  it("takes the notice away when a late page answers", () => {
    render()
    act(() => { vi.advanceTimersByTime(THREE_SECONDS) })
    expect(document.body.textContent).toContain("frame-ancestors")
    arrive(readyMessage())
    expect(document.body.textContent).not.toContain("frame-ancestors")
  })

  it("waits again when the frame is pointed at another page", () => {
    render()
    arrive(readyMessage())
    render({ previewUrl: `${PAGE}/de/home` })
    act(() => { vi.advanceTimersByTime(THREE_SECONDS) })
    expect(document.body.textContent).toContain("frame-ancestors")
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe(`${PAGE}/de/home`)
  })
})

describe("languages", () => {
  it("edits the current language's text inside one shared array", () => {
    const shared = {
      title: "Home",
      body: [{ type: "hero", data: { heading: { en: "Welcome", de: "Willkommen" } } }],
    }
    const localizedHeading = { ...BLOCK_TYPES[0]!, fields: [testField({ name: "heading", label: "Heading", localized: true })] }
    const field = testField({ name: "body", widget: "blocks", options: { blockTypes: [localizedHeading] } })
    render({ values: shared, locale: "de", field })
    arrive(blockSelectMessage("body", np(0)))
    expect(panel().querySelector<HTMLInputElement>("#field-heading")?.value).toBe("Willkommen")
  })

  it("uses the current language's array when each language has its own, and leaves the others alone", () => {
    const separate = testField({ name: "body", widget: "blocks", localized: true, options: { blockTypes: BLOCK_TYPES } })
    render({ values: { title: "Home", body: { en: [hero, prose], de: [grid] } }, locale: "de", field: separate })
    arrive(blockDuplicateMessage("body", np(0)))
    expect(current["body"]).toEqual({ en: [hero, prose], de: [grid, grid] })
  })

  it("copies the default language's blocks into an empty language, as a change to the form", () => {
    const separate = testField({ name: "body", widget: "blocks", localized: true, options: { blockTypes: BLOCK_TYPES } })
    render({ values: { title: "Home", body: { en: [hero] } }, locale: "de", field: separate })
    arrive(readyMessage())
    expect(changes).toEqual([])
    act(() => { button(panel(), "Copy from default language").click() })
    expect(current["body"]).toEqual({ en: [hero], de: [hero] })
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it("asks before it replaces a language that already has blocks, and replaces only on the answer", () => {
    const separate = testField({ name: "body", widget: "blocks", localized: true, options: { blockTypes: BLOCK_TYPES } })
    render({ values: { title: "Home", body: { en: [hero], de: [prose] } }, locale: "de", field: separate })
    arrive(readyMessage())
    act(() => { button(panel(), "Copy from default language").click() })
    expect(current["body"]).toEqual({ en: [hero], de: [prose] })
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')
    expect(dialog?.textContent).toContain("body")
    act(() => { button(dialog!, "Cancel").click() })
    expect(current["body"]).toEqual({ en: [hero], de: [prose] })
    act(() => { button(panel(), "Copy from default language").click() })
    act(() => { button(document.querySelector<HTMLElement>('[role="alertdialog"]')!, "Replace").click() })
    expect(current["body"]).toEqual({ en: [hero], de: [hero] })
  })

  it("offers no copy action in the default language, nor with a shared array", () => {
    const separate = testField({ name: "body", widget: "blocks", localized: true, options: { blockTypes: BLOCK_TYPES } })
    render({ values: { title: "Home", body: { de: [grid] } }, locale: "en", field: separate })
    expect(findButton(panel(), "Copy from default language")).toBeUndefined()
    render({ values: { title: "Home", body: [] }, locale: "de" })
    expect(findButton(panel(), "Copy from default language")).toBeUndefined()
  })
})
