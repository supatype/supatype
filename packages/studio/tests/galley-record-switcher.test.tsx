// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { GalleyRecordSwitcher } from "../src/components/GalleyRecordSwitcher.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { act, advance, button, isolateEachTest, mount, settle, testClient, testField, testModel } from "./support.js"
import { ENGLISH } from "./support-galley.js"

/**
 * Galley's title pill opens the model's records, so a writer moves to the next talk without going
 * back to the list. The view, pane and language stay as they were, and unsaved edits are asked about.
 */

isolateEachTest()

const TALK = testModel({
  name: "talk",
  label: "Talk",
  labelPlural: "Talks",
  tableName: "talks",
  fields: [testField({ name: "id" }), testField({ name: "title" })],
  listColumns: ["id", "title"],
  searchFields: ["title"],
})

const ROWS = [{ id: "1", title: "Opening keynote" }, { id: "2", title: "Closing panel" }, { id: "3", title: "" }]

let requested: URL[] = []

beforeEach(() => {
  requested = []
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    requested.push(url)
    const search = url.searchParams.get("or")
    return Response.json(search === null ? ROWS : ROWS.filter((r) => r.title.includes("panel")))
  })
})

function Where(): React.ReactElement {
  const { pathname, search } = useLocation()
  return <output data-where>{pathname + search}</output>
}

async function open(dirty = false): Promise<HTMLElement> {
  const { container } = await mount(
    <MemoryRouter initialEntries={["/models/talk/1?view=galley&pane=blocks"]}>
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <LocaleContext.Provider value={ENGLISH}>
          <GalleyRecordSwitcher switcher={{ model: TALK, recordId: "1", dirty }}>Talk Opening keynote</GalleyRecordSwitcher>
          <Where />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>
    </MemoryRouter>,
  )
  await act(() => { button(container, "Talk Opening keynote").click() })
  await settle(4)
  return container
}

const options = (c: ParentNode): HTMLElement[] => [...c.querySelectorAll<HTMLElement>("[role=option]")]
const where = (c: ParentNode): string | null | undefined => c.querySelector("[data-where]")?.textContent

describe("the record switcher in Galley's title pill", () => {
  it("lists the model's records by title, the open one marked, an untitled one by its id", async () => {
    const container = await open()
    expect(options(container).map((o) => o.textContent)).toEqual(["Opening keynote", "Closing panel", "3"])
    expect(options(container).map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false", "false"])
  })

  it("opens the record picked in the same view and language", async () => {
    const container = await open()
    await act(() => { options(container)[1]!.click() })
    expect(where(container)).toBe("/models/talk/2?view=galley&pane=blocks")
    expect(container.querySelector("[role=option]")).toBeNull()
  })

  it("searches the model's search fields", async () => {
    const container = await open()
    const input = container.querySelector<HTMLInputElement>("input[aria-label='Search Talks']")!
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "panel")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await advance(300)
    expect(requested.at(-1)?.searchParams.get("or")).toContain("title.ilike")
    expect(options(container).map((o) => o.textContent)).toEqual(["Closing panel"])
  })

  it("asks before leaving unsaved edits, and stays on Cancel", async () => {
    const container = await open(true)
    await act(() => { options(container)[1]!.click() })
    expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("Leave without saving?")
    await act(() => { button(document.body, "Cancel").click() })
    expect(where(container)).toBe("/models/talk/1?view=galley&pane=blocks")
    expect(document.querySelector("[role=alertdialog]")).toBeNull()
  })

  it("leaves unsaved edits once the writer says so", async () => {
    const container = await open(true)
    await act(() => { options(container)[1]!.click() })
    const dialog = document.querySelector<HTMLElement>("[role=alertdialog]")!
    await act(() => { button(dialog, "Leave without saving").click() })
    expect(where(container)).toBe("/models/talk/2?view=galley&pane=blocks")
  })
})
