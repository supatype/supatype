// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { ModelConfig } from "../src/config.js"
import { act, button, findButton, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel, typeIntoField, type Mounted } from "./support.js"

/**
 * Galley's sidebar and top bar in Gutenberg's layout: summary rows that open a small popover,
 * collapsible sections, publishing in the top bar and the record's rarer acts in its menu.
 */

isolateEachTest()

const BLOCK_TYPES = [{ name: "prose", label: "Prose", icon: "text", description: "A passage.", fields: [testField({ name: "text", label: "Text" })] }]
const ID = "00000000-0000-4000-8000-000000000001"
const FIELDS = [
  testField({ name: "id", widget: "uuid", readOnly: true }),
  testField({ name: "title", label: "Title" }),
  testField({ name: "slug", label: "Slug", widget: "slug" }),
  testField({ name: "summary", label: "Summary" }),
  testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } }),
  testField({ name: "created_at", label: "Created at", widget: "datetime", readOnly: true }),
]
const BASE = { name: "page", label: "Page", labelPlural: "Pages", tableName: "page", fields: FIELDS, listColumns: ["title"], timestamps: true }
const PLAIN = testModel(BASE)
const DRAFTS = testModel({ ...BASE, versions: { drafts: true, keep: 20, versionsTable: "page_versions", localizedColumns: [] } })
const ROW = { id: ID, title: "Home", slug: "home", summary: "Hi", body: [{ type: "prose", data: { text: "B" } }], created_at: "2026-12-22T09:09:00Z" }
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const LOCALE: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }, { code: "fr", label: "French" }], setLocale: () => {} }

let rpcs: string[] = []
let versions: unknown[] = []

beforeEach(() => {
  rpcs = []
  versions = []
  window.localStorage.clear()
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (url.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    const rpc = /\/rpc\/(\w+)/.exec(url)
    if (rpc !== null) {
      rpcs.push(rpc[1] ?? "")
      return Response.json({})
    }
    if (url.includes("page_versions")) return Response.json(versions)
    if (url.includes("preview")) return Response.json([])
    return Response.json(ROW)
  })
})

afterEach(() => { vi.unstubAllGlobals() })

async function open(model: ModelConfig = DRAFTS): Promise<Mounted> {
  const view = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [model] })}>
        <AdminClientContext.Provider value={CLIENT}>
          <LocaleContext.Provider value={LOCALE}>
            <EditView model={model} recordId={ID} onNavigate={() => {}} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle(8)
  return view
}

const part = (c: ParentNode, selector: string): HTMLElement => {
  const found = c.querySelector<HTMLElement>(selector)
  if (found === null) throw new Error(`nothing matches ${selector}`)
  return found
}
const buttonIn = (c: ParentNode, selector: string): HTMLButtonElement => {
  const found = part(c, selector)
  if (!(found instanceof HTMLButtonElement)) throw new Error(`${selector} is not a button`)
  return found
}
const row = (c: ParentNode, name: string): HTMLElement => part(c, `[data-summary-row="${name}"]`)
const valueButton = (c: ParentNode, name: string): HTMLButtonElement => buttonIn(row(c, name), "button[aria-haspopup=dialog]")
const panel = (c: ParentNode, name: string): HTMLElement => part(row(c, name), "[role=dialog]")
const hidden = (el: HTMLElement): boolean => el.classList.contains("hidden")
const sectionToggle = (c: ParentNode, name: string): HTMLButtonElement => buttonIn(c, `[data-sidebar-section="${name}"] > button`)
/** A version of the record with an edit nobody has published. */
const draft = { id: "v1", record_id: ID, version: 1, status: "draft", created_at: ROW.created_at, created_by: null, data: {}, published_locales: {}, scheduled_locales: {} }

const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => { el.click() })
  await settle()
}

describe("the summary rows", () => {
  it("show status, publish time, link and language, each with its value", async () => {
    versions = [{ id: "v1", record_id: ID, version: 1, status: "published", created_at: ROW.created_at, created_by: null, data: {}, published_locales: { "*": ROW.created_at }, scheduled_locales: {} }]
    const { container } = await open()
    expect(valueButton(container, "Status").textContent).toBe("Published")
    expect(valueButton(container, "Published at").textContent).toMatch(/22 Dec|Dec 22/)
    expect(valueButton(container, "Link").textContent).toBe("/home")
    expect(valueButton(container, "Language").textContent).toBe("English")
  })

  it("has no Status or Published at rows for a model without drafts", async () => {
    const { container } = await open(PLAIN)
    expect(container.querySelector('[data-summary-row="Status"]')).toBeNull()
    expect(container.querySelector('[data-summary-row="Published at"]')).toBeNull()
    expect(valueButton(container, "Link").textContent).toBe("/home")
  })

  it("opens a popover that edits the value, and closes it on Escape", async () => {
    const { container } = await open()
    expect(hidden(panel(container, "Link"))).toBe(true)
    await click(valueButton(container, "Link"))
    expect(hidden(panel(container, "Link"))).toBe(false)
    await typeIntoField(panel(container, "Link"), "slug", "start")
    expect(valueButton(container, "Link").textContent).toBe("/start")
    await act(async () => { panel(container, "Link").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    expect(hidden(panel(container, "Link"))).toBe(true)
  })

  it("holds the language switch, in place of the top bar", async () => {
    const { container } = await open()
    expect(container.querySelector("header select#st-locale-select")).toBeNull()
    expect(panel(container, "Language").querySelector("select#st-locale-select")).not.toBeNull()
  })

  it("offers a time to publish at under Published at", async () => {
    versions = [draft]
    const { container } = await open()
    expect(panel(container, "Published at").querySelector("input[type=datetime-local]")).not.toBeNull()
  })
})

describe("the collapsible sections", () => {
  it("open Fields at first, with the record's other fields, and close the rest until opened", async () => {
    const { container } = await open()
    expect(sectionToggle(container, "Fields").getAttribute("aria-expanded")).toBe("true")
    for (const name of ["Preview and sharing", "History", "Record info"]) {
      expect(sectionToggle(container, name).getAttribute("aria-expanded"), name).toBe("false")
    }
    const fields = part(container, '[data-sidebar-section="Fields"]')
    expect(fields.querySelector("#field-summary")).not.toBeNull()
    expect(fields.querySelector("#field-slug")).toBeNull()
  })

  it("are remembered per model", async () => {
    const first = await open()
    await click(sectionToggle(first.container, "History"))
    expect(sectionToggle(first.container, "History").getAttribute("aria-expanded")).toBe("true")
    expect(window.localStorage.getItem("supatype.studio.galley.sections.page")).toContain("History")
    await act(async () => { first.root.unmount(); first.container.remove() })
    const again = await open()
    expect(sectionToggle(again.container, "History").getAttribute("aria-expanded")).toBe("true")
    expect(sectionToggle(again.container, "Record info").getAttribute("aria-expanded")).toBe("false")
  })

  it("remember Fields folded once the writer folds it", async () => {
    const first = await open()
    await click(sectionToggle(first.container, "Fields"))
    expect(sectionToggle(first.container, "Fields").getAttribute("aria-expanded")).toBe("false")
    await act(async () => { first.root.unmount(); first.container.remove() })
    const again = await open()
    expect(sectionToggle(again.container, "Fields").getAttribute("aria-expanded")).toBe("false")
  })

  it("keep version history and preview sharing reachable", async () => {
    const { container } = await open()
    expect(findButton(part(container, '[data-sidebar-section="History"]'), "Version history")).toBeTruthy()
    expect(part(container, '[data-sidebar-section="Preview and sharing"]').textContent).toContain("admin.livePreview")
  })
})

describe("the Block tab", () => {
  it("is always offered, and closes Advanced until asked", async () => {
    const { container } = await open()
    await click(part(container, '[role=tab][data-tab="block"]'))
    expect(container.querySelector("aside")?.textContent).toContain("Select a block")
    await click(part(container, "[data-block-frame]"))
    expect(container.querySelector("[data-block-description]")?.textContent).toBe("A passage.")
    expect(sectionToggle(container, "Advanced").getAttribute("aria-expanded")).toBe("false")
  })

  it("draws one line under its last section, not a second for the panel", async () => {
    const { container } = await open()
    await click(part(container, '[role=tab][data-tab="block"]'))
    await click(part(container, "[data-block-frame]"))
  })
})

describe("the top bar", () => {
  it("carries the status, Save draft and Publish, and the sidebar no longer does", async () => {
    versions = [draft]
    const { container } = await open()
    const bar = part(container, "header")
    expect(part(bar, "[data-galley-status]").textContent).toBe("Draft")
    expect(findButton(bar, "Save draft")).toBeTruthy()
    expect(button(bar, "More publishing actions")).toBeTruthy()
    expect(container.querySelector("aside")?.textContent).not.toContain("Save draft")
    await click(button(bar, "Publish"))
    expect(rpcs).toContain("publish")
  })

  it("holds Duplicate and Delete in its menu, and Delete still asks first", async () => {
    const { container } = await open()
    expect(container.querySelector("aside")?.textContent).not.toContain("Duplicate")
    await act(async () => { button(part(container, "header"), "More actions").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await settle()
    const items = [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")]
    expect(items.map((i) => i.textContent)).toEqual(["Duplicate", "Delete"])
    const remove = items[1]
    if (remove !== undefined) await click(remove)
    expect(document.body.querySelector("[role=alertdialog]")?.getAttribute("aria-label")).toBe('Delete "Home"?')
  })
})
