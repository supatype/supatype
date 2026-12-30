// @vitest-environment jsdom
import React, { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import {
  browseMessage,
  editMessage,
  fieldInputMessage,
  readyMessage,
  recordOpenMessage,
  recordSavedMessage,
  type BridgeMessage,
} from "@supatype/client/bindings"
import { SiteRecordPanel, useSiteEditing, type SiteChange, type SiteEditing } from "../src/index.js"
import { mount, serve, settle, type Mounted, type Server } from "./support-autosave.js"
import { act, button, chooseFromRecordMenu, findButton, typeIntoField } from "./support.js"

/** Editing saved content on the project's own site: a host's frame, the page's messages and the panel. */

const PAGE = "https://app.example.com"
const U1 = { model: "units", id: "u1" }
const U2 = { model: "Unit", id: "u2" }

let server: Server
let view: Mounted
let post: MockInstance<Window["postMessage"]>
let site: SiteEditing
let changes: SiteChange[]

interface Shown {
  enabled?: boolean
  live?: boolean
  previewUrl?: string | null
}

function Host({ enabled = true, live = true, previewUrl = `${PAGE}/` }: Shown): React.ReactElement {
  const ref = useRef<HTMLIFrameElement>(null)
  site = useSiteEditing({ frame: { ref, previewUrl }, enabled, live, onSaved: (change) => { changes.push(change) } })
  return (
    <>
      <iframe ref={ref} title="preview" />
      <SiteRecordPanel site={site} />
    </>
  )
}

const show = (props: Shown = {}): Promise<void> => view.render(<Host {...props} />)

/** A message from the framed page. */
async function arrive(data: BridgeMessage, origin = PAGE): Promise<void> {
  const event = Object.assign(new Event("message"), { data, origin, source: window })
  await act(async () => { window.dispatchEvent(event) })
  await settle()
}

const sent = (): unknown[] => post.mock.calls.map((call): unknown => call[0])
const sentOf = (type: BridgeMessage["type"]): unknown[] =>
  sent().filter((m) => typeof m === "object" && m !== null && "type" in m && m.type === type)
const panel = (): HTMLElement | null => document.querySelector('[aria-label="Edit what is on your site"]')
const heading = (): string => panel()?.querySelector("h2")?.textContent ?? ""
const input = (name: string): string | undefined => panel()?.querySelector<HTMLInputElement>(`#field-${name}`)?.value
const type = (name: string, text: string): Promise<void> => typeIntoField(document.body, name, text)
const press = async (text: string): Promise<void> => {
  await act(async () => { button(document.body, text).click() })
  await settle()
}

beforeEach(() => {
  window.localStorage.clear()
  changes = []
  server = serve()
  view = mount()
  post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
})

afterEach(async () => {
  await view.unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(record = U1, field?: string): Promise<void> {
  await arrive(readyMessage(["live", "fields", "text"]))
  await arrive(recordOpenMessage(record, field))
}

describe("browsing", () => {
  it("is offered when the page is ready, and withdrawn when the host turns it off", async () => {
    await show()
    post.mockClear()
    await arrive(readyMessage())
    expect(sent()).toEqual([browseMessage(true)])
    expect(post.mock.calls[0]?.[1]).toBe(PAGE)
    await show({ enabled: false })
    expect(sent()).toContainEqual(browseMessage(false))
  })

  it("says how large the page is drawn, and again when that changes", async () => {
    const resized: Array<() => void> = []
    vi.stubGlobal("ResizeObserver", class {
      constructor(act: () => void) { resized.push(act) }
      observe(): void {}
      disconnect(): void {}
    })
    vi.spyOn(HTMLIFrameElement.prototype, "offsetWidth", "get").mockReturnValue(1280)
    const drawn = vi.spyOn(HTMLIFrameElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 400))
    await show()
    await arrive(readyMessage())
    expect(sent().at(-1)).toEqual(browseMessage(true, 0.5))
    drawn.mockReturnValue(new DOMRect(0, 0, 320, 400))
    resized.at(-1)?.()
    expect(sent().at(-1)).toEqual(browseMessage(true, 0.25))
  })

  it("is never offered to someone who only reads, who can open nothing", async () => {
    server.role = "viewer"
    await show()
    await open()
    expect(sentOf("supatype:browse")).toEqual([])
    expect(panel()).toBeNull()
  })

  it("hears nothing from another origin", async () => {
    await show()
    await arrive(recordOpenMessage(U1), "https://elsewhere.example.com")
    expect(panel()).toBeNull()
  })
})

describe("availability", () => {
  it("waits for a page that says it offers its records, at the address now shown", async () => {
    await show()
    expect(site.available).toBe(false)
    await arrive(readyMessage(["live"]))
    expect(site.available).toBe(false)
    await arrive(readyMessage(["live"], { records: true }))
    expect(site.available).toBe(true)
    await show({ previewUrl: "https://other.example.com/" })
    expect(site.available).toBe(false)
  })

  it("is false while turned off, and for someone who only reads", async () => {
    await show({ enabled: false })
    await arrive(readyMessage(["live"], { records: true }))
    expect(site.available).toBe(false)
    await show({ enabled: true })
    expect(site.available).toBe(true)
    server.role = "viewer"
    await view.unmount()
    view = mount()
    await show()
    await arrive(readyMessage(["live"], { records: true }))
    expect(site.available).toBe(false)
  })
})

describe("the same record picked again", () => {
  it("marks the field, and neither reads the record again nor drops what is typed", async () => {
    await show()
    await open()
    await type("name", "Typed")
    const before = sentOf("supatype:edit").length
    await arrive(recordOpenMessage(U1, "name"))
    expect(input("name")).toBe("Typed")
    expect(panel()?.querySelector("#field-name")?.classList.contains("ring-2")).toBe(true)
    expect(sentOf("supatype:edit")).toHaveLength(before)
    expect(server.writes).toEqual([])
  })

  it("calls off a switch still waiting on a save", async () => {
    await show()
    await open()
    server.holding = true
    await type("description", "Held")
    await arrive(recordOpenMessage(U2))
    await arrive(recordOpenMessage(U1, "name"))
    await act(async () => { server.release() })
    await settle()
    expect(heading()).toBe("Unit: Sea view")
  })
})

describe("the keyboard", () => {
  it("stays where it is while a record with rich text and blocks opens", async () => {
    await show()
    const elsewhere = document.createElement("input")
    document.body.append(elsewhere)
    elsewhere.focus()
    await open(U1, "notes")
    await settle(2_000)
    expect(panel()?.querySelector("[contenteditable]")).not.toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })
})

describe("turning editing off", () => {
  it("saves what is waiting before the panel closes", async () => {
    await show()
    await open()
    await type("description", "Before off")
    await show({ enabled: false })
    expect(server.writes.map((w) => w.body)).toEqual([{ description: "Before off" }])
    expect(panel()).toBeNull()
  })

  it("saves what is waiting when the preview goes away", async () => {
    await show()
    await open()
    await type("description", "Before gone")
    await show({ previewUrl: null })
    expect(server.writes.map((w) => w.body)).toEqual([{ description: "Before gone" }])
    expect(panel()).toBeNull()
  })

  it("asks about what cannot be saved rather than dropping it", async () => {
    await show()
    await open()
    await type("name", "")
    await show({ enabled: false })
    expect(document.body.textContent).toContain("Leave without saving?")
    expect(input("name")).toBe("")
  })
})

describe("opening a record", () => {
  it("finds it by table name, then sends its values and turns on editing under the page's own name", async () => {
    await show()
    await open()
    expect(heading()).toBe("Unit: Sea view")
    expect(site.open).toEqual({ model: "Unit", recordId: "u1", title: "Sea view" })
    const order = sent().flatMap((m) => (typeof m === "object" && m !== null && "type" in m ? [m.type] : []))
    expect(order.indexOf("supatype:live-preview")).toBeLessThan(order.indexOf("supatype:edit"))
    expect(sent()).toContainEqual(editMessage(true, U1))
  })

  it("says plainly that a name it does not know cannot be edited", async () => {
    await show()
    await arrive(recordOpenMessage({ model: "Spaceship", id: "s1" }))
    expect(panel()?.textContent).toContain("there is nothing called Spaceship")
    expect(sentOf("supatype:edit")).toEqual([])
  })

  it("marks the field clicked without taking the keyboard", async () => {
    await show()
    const focused = document.activeElement
    await open(U1, "description")
    expect(panel()?.querySelector("#field-description")?.classList.contains("ring-2")).toBe(true)
    expect(document.activeElement).toBe(focused)
  })

  it("sends browsing and the record again after the page reloads", async () => {
    await show()
    await open()
    post.mockClear()
    await arrive(readyMessage())
    expect(sent()).toContainEqual(browseMessage(true))
    expect(sentOf("supatype:live-preview")).not.toEqual([])
    expect(sent()).toContainEqual(editMessage(true, U1))
  })
})

describe("saving from the page", () => {
  it("saves what is typed on the page, then tells the page and the host which fields", async () => {
    await show()
    await open()
    await arrive(fieldInputMessage("description", "Right on the beach"))
    await settle(1_000)
    expect(server.writes.map((w) => [w.id, w.body])).toEqual([["u1", { description: "Right on the beach" }]])
    expect(sent()).toContainEqual(recordSavedMessage(U1, ["description"]))
    expect(changes).toEqual([{ model: "Unit", recordId: "u1", title: "Sea view", fields: ["Description"] }])
    expect(panel()?.textContent).toContain("Saved. Visitors see this now")
  })

  it("names the model's blocks field for words typed in a block", async () => {
    await show()
    await open()
    await arrive(fieldInputMessage("sections", "Welcome", { path: [{ field: "sections", index: 0 }], sub: "heading" }))
    await settle(1_000)
    expect(sent()).toContainEqual(recordSavedMessage(U1, ["sections"]))
  })

  it("does not say visitors see it while the site is not live", async () => {
    await show({ live: false })
    await open()
    await type("description", "Quiet")
    await settle(1_000)
    expect(panel()?.textContent).toContain("Saved")
    expect(panel()?.textContent).not.toContain("Visitors see this now")
  })

  it("saves the first record when another is picked, and applies nothing of it to the second", async () => {
    await show()
    await open()
    await type("description", "First")
    server.holding = true
    await arrive(recordOpenMessage(U2))
    // Still the first while its save is on its way: what the page types now is the first's.
    expect(heading()).toBe("Unit: Sea view")
    await arrive(fieldInputMessage("name", "Sea view 2"))
    await act(async () => { server.release() })
    await settle()
    expect(heading()).toBe("Unit: Garden room")
    expect(input("name")).toBe("Garden room")
    await settle(5_000)
    expect(server.writes.map((w) => w.id)).toEqual(["u1", "u1"])
    expect(server.rows.get("units/u2")?.["name"]).toBe("Garden room")
    const offAt = sent().findIndex((m) => JSON.stringify(m) === JSON.stringify(editMessage(false)))
    const onAt = sent().findIndex((m) => JSON.stringify(m) === JSON.stringify(editMessage(true, U2)))
    expect(offAt).toBeGreaterThan(-1)
    expect(offAt).toBeLessThan(onAt)
  })

  it("asks before leaving a record that cannot be saved, and stays when told to", async () => {
    await show()
    await open()
    await type("name", "")
    await arrive(recordOpenMessage(U2))
    expect(document.body.textContent).toContain("Leave without saving?")
    await press("Cancel")
    expect(heading()).toContain("Unit")
    expect(input("name")).toBe("")
    await arrive(recordOpenMessage(U2))
    await press("Leave without saving")
    expect(heading()).toBe("Unit: Garden room")
    expect(server.writes).toEqual([])
  })

  it("asks before closing when the save was refused", async () => {
    await show()
    await open()
    server.refusing = true
    await type("description", "Refused")
    await press("Close")
    expect(document.body.textContent).toContain("Leave without saving?")
    expect(panel()).not.toBeNull()
  })

  it("saves on Close, turns editing off and leaves browsing on", async () => {
    await show()
    await open()
    await type("description", "Closing")
    post.mockClear()
    await press("Close")
    expect(server.writes).toHaveLength(1)
    expect(panel()).toBeNull()
    expect(site.open).toBeNull()
    expect(sent()).toContainEqual(editMessage(false))
    expect(sent()).not.toContainEqual(browseMessage(false))
  })

  it("saves when the panel is taken away", async () => {
    await show()
    await open()
    await type("description", "Gone")
    await view.unmount()
    expect(server.writes).toHaveLength(1)
  })
})

describe("adding and deleting", () => {
  it("adds another through an empty form and Create, never by itself", async () => {
    await show()
    await open()
    await press("Add another unit")
    expect(heading()).toBe("New unit")
    expect(input("name")).toBe("")
    await type("name", "Loft")
    await settle(10_000)
    expect(server.writes).toEqual([])
    await press("Create")
    expect(server.writes.map((w) => w.method)).toEqual(["POST"])
    expect(heading()).toBe("Unit: Loft")
    expect(sent()).toContainEqual(recordSavedMessage({ model: "units", id: "new1" }, ["name"]))
    expect(changes.at(-1)).toMatchObject({ model: "Unit", recordId: "new1", title: "Loft", fields: ["Name"] })
  })

  it("asks first, then deletes, tells the page and closes", async () => {
    await show()
    await open()
    await chooseFromRecordMenu("Delete")
    expect(server.writes).toEqual([])
    await press("Delete")
    expect(server.writes.map((w) => w.method)).toEqual(["DELETE"])
    expect(panel()).toBeNull()
    // Every column a person fills, so a page showing the record reads itself again; never a stamp.
    expect(sentOf("supatype:record-saved")).toEqual([recordSavedMessage(U1, ["name", "description", "notes", "sections"])])
    expect(changes).toEqual([{ model: "Unit", recordId: "u1", title: "Sea view", fields: [] }])
  })

  it("opens a global by name, with nothing to add or delete", async () => {
    await show()
    await arrive(readyMessage())
    await arrive(recordOpenMessage({ model: "site_settings" }))
    expect(heading()).toBe("Site settings")
    expect(sent()).toContainEqual(editMessage(true, { model: "site_settings" }))
    expect(findButton(document.body, "More actions")).toBeUndefined()
    await arrive(fieldInputMessage("heading", "Hi"))
    await settle(1_000)
    expect(server.writes.map((w) => w.body)).toEqual([{ heading: "Hi" }])
    expect(sent()).toContainEqual(recordSavedMessage({ model: "site_settings" }, ["heading"]))
    expect(changes).toEqual([{ model: "siteSettings", title: "Site settings", fields: ["Heading"] }])
  })

  it("opens the full editor at the record's own route", async () => {
    await show()
    await open()
    expect(findButton(document.body, "Open in full editor")).toBeDefined()
  })
})
