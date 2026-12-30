// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { GlobalEditView } from "../src/views/GlobalEditView.js"
import { Leavable, mount, serve, SETTINGS, settle, UNIT, type Mounted, type Server } from "./support-autosave.js"
import { act, button, findButton, typeIntoField } from "./support.js"

/** The "Auto save" switch of the normal editor, and what saving by itself does. */

let server: Server
let view: Mounted

beforeEach(() => {
  window.localStorage.clear()
  server = serve()
  view = mount()
})

afterEach(async () => {
  await view.unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const editor = <Leavable><EditView model={UNIT} recordId="u1" onNavigate={() => undefined} /></Leavable>
const toggle = (): HTMLButtonElement | null => view.container.querySelector('[role="switch"][aria-label="Auto save"]')
const press = async (text: string): Promise<void> => {
  await act(async () => { button(document.body, text).click() })
  await settle()
}
const type = (name: string, text: string): Promise<void> => typeIntoField(view.container, name, text)
const input = (name: string): string | undefined => view.container.querySelector<HTMLInputElement>(`#field-${name}`)?.value
const bodies = (): Record<string, unknown>[] => server.writes.map((w) => w.body)

async function open(autoSave: boolean): Promise<void> {
  if (autoSave) window.localStorage.setItem("supatype.studio.autoSave", "on")
  await view.render(editor)
}

describe("the switch", () => {
  it("is off until turned on, and nothing saves by itself", async () => {
    await open(false)
    expect(toggle()?.getAttribute("aria-checked")).toBe("false")
    await type("name", "Sea views")
    await settle(10_000)
    expect(server.writes).toEqual([])
  })

  it("is remembered in this browser", async () => {
    await open(false)
    await act(async () => { toggle()?.click() })
    expect(window.localStorage.getItem("supatype.studio.autoSave")).toBe("on")
  })

  it("says changes go live at once on a model without drafts", async () => {
    await open(false)
    const note = document.getElementById(toggle()?.getAttribute("aria-describedby") ?? "")
    expect(note?.textContent).toContain("go live at once")
  })

  it("is not offered on a new record, or to someone who only reads", async () => {
    await view.render(<EditView model={UNIT} onNavigate={() => undefined} />)
    expect(toggle()).toBeNull()
    server.role = "viewer"
    await view.render(<EditView key="u1" model={UNIT} recordId="u1" onNavigate={() => undefined} />)
    expect(input("name")).toBe("Sea view")
    expect(toggle()).toBeNull()
  })
})

describe("saving by itself", () => {
  it("writes nothing for a record that was only opened", async () => {
    await open(true)
    await settle(10_000)
    expect(server.writes).toEqual([])
  })

  it("waits a second after the last change, then sends only what changed", async () => {
    await open(true)
    await type("name", "Sea vi")
    await settle(600)
    await type("name", "Sea views")
    await settle(999)
    expect(server.writes).toEqual([])
    await settle(1)
    expect(bodies()).toEqual([{ name: "Sea views" }])
    expect(view.container.querySelector('[data-ui="saved-notice"]')).not.toBeNull()
  })

  it("keeps Save working", async () => {
    await open(true)
    await type("name", "By hand")
    await press("Save")
    await settle(5_000)
    expect(bodies()).toEqual([{ name: "By hand" }])
  })

  it("never has two saves on their way, and saves what was typed during one after it", async () => {
    await open(true)
    server.holding = true
    await type("name", "One")
    await settle(1_000)
    await type("name", "Two")
    await settle(3_000)
    expect(bodies()).toEqual([{ name: "One" }])
    await act(async () => { server.release() })
    await settle(1_000)
    expect(bodies()).toEqual([{ name: "One" }, { name: "Two" }])
    expect(server.most).toBe(1)
  })

  it("says why it is waiting instead of painting the field, and saves once it passes", async () => {
    await open(true)
    await type("name", "")
    await settle(5_000)
    expect(server.writes).toEqual([])
    expect(view.container.textContent).toContain("Not saved yet: Name is needed")
    expect(view.container.querySelector("#field-name-error")).toBeNull()
    await type("name", "Back")
    await settle(1_000)
    expect(bodies()).toEqual([{ name: "Back" }])
  })

  it("shows a refusal and does not try again until something changes", async () => {
    await open(true)
    server.refusing = true
    // Held, so the screen sees the save on its way and then back, as it does over a network.
    server.holding = true
    await type("name", "No")
    await settle(1_000)
    await act(async () => { server.release() })
    await settle()
    await settle(20_000)
    expect(server.writes).toHaveLength(1)
    expect(view.container.querySelector('[data-ui="error-banner"]')).not.toBeNull()
    server.refusing = false
    await type("name", "Yes")
    await settle(1_000)
    expect(bodies()).toEqual([{ name: "No" }, { name: "Yes" }])
  })

  it("undoes the last auto save and saves that", async () => {
    await open(true)
    await type("name", "Mistake")
    await settle(1_000)
    await press("Undo")
    expect(input("name")).toBe("Sea view")
    expect(bodies()).toEqual([{ name: "Mistake" }, { name: "Sea view" }])
    expect(findButton(view.container, "Undo")).toBeUndefined()
  })

  it("saves at once when the tab is hidden", async () => {
    await open(true)
    await type("name", "Hidden")
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
    await settle()
    expect(bodies()).toEqual([{ name: "Hidden" }])
    vi.restoreAllMocks()
  })

  it("saves at once when the record is left", async () => {
    await open(true)
    await type("name", "Leaving")
    await press("Toggle view")
    expect(bodies()).toEqual([{ name: "Leaving" }])
  })

  it("keeps what could not be saved and puts it back when the record is opened again", async () => {
    await open(true)
    await type("name", "")
    await type("description", "Kept")
    await press("Toggle view")
    expect(server.writes).toEqual([])
    await press("Toggle view")
    expect(input("description")).toBe("Kept")
    expect(input("name")).toBe("")
    expect(view.container.textContent).toContain("You left before these changes were saved")
  })

  it("asks the browser to check before the page closes on unsaved changes", async () => {
    await open(true)
    await type("name", "")
    const closing = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(closing)
    expect(closing.defaultPrevented).toBe(true)
  })
})

describe("a global", () => {
  it("saves only the field that changed", async () => {
    window.localStorage.setItem("supatype.studio.autoSave", "on")
    await view.render(<GlobalEditView global={SETTINGS} />)
    await type("heading", "Hello")
    await settle(1_000)
    expect(bodies()).toEqual([{ heading: "Hello" }])
  })
})
