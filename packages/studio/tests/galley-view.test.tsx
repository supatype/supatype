// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { StudioCore } from "../src/StudioCore.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { ModelConfig } from "../src/config.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel, typeIntoField, type Mounted } from "./support.js"

/**
 * Galley is the full-screen editing view of every record. With a blocks or rich text field the title
 * is a heading, those fields are the document and everything else is in the sidebar's Record tab;
 * the form holds every main field in its column.
 */

isolateEachTest()

const BLOCK_TYPES = [{ name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] }]
const ID = "00000000-0000-4000-8000-000000000001"
const idField = testField({ name: "id", widget: "uuid", readOnly: true })
const titleField = testField({ name: "title", label: "Title" })
const summaryField = testField({ name: "summary", label: "Summary" })
const bodyField = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
const noteField = testField({ name: "notes", label: "Notes", widget: "richtext" })
const PAGE = testModel({ name: "page", label: "Page", labelPlural: "Pages", tableName: "page", fields: [idField, titleField, summaryField, bodyField, noteField], listColumns: ["title"] })
const PLAIN = testModel({ name: "note", label: "Note", labelPlural: "Notes", tableName: "note", fields: [idField, titleField, summaryField], listColumns: ["title"] })
const ROW = { id: ID, title: "Home", summary: "Hi", body: [{ type: "prose", data: { text: "B" } }], notes: null }
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const EN: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => {} }

let search = ""
let writes: Array<{ method: string; body: string }> = []

function Probe(): null {
  search = useLocation().search
  return null
}

beforeEach(() => {
  writes = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    if (init?.method === "PATCH" || init?.method === "POST") writes.push({ method: init.method, body: String(init.body) })
    return Response.json(ROW)
  })
})

afterEach(() => { vi.unstubAllGlobals() })

async function open(model: ModelConfig, url = "/"): Promise<Mounted> {
  const view = await mount(
    <MemoryRouter initialEntries={[url]}>
      <Probe />
      <AdminConfigContext.Provider value={testConfig({ models: [model] })}>
        <AdminClientContext.Provider value={CLIENT}>
          <LocaleContext.Provider value={EN}>
            <EditView model={model} recordId={ID} onNavigate={() => {}} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle(8)
  return view
}

const tab = (c: ParentNode, name: string): HTMLButtonElement | null => c.querySelector<HTMLButtonElement>(`[role=tab][data-tab="${name}"]`)
const selected = (c: ParentNode, name: string): boolean => tab(c, name)?.getAttribute("aria-selected") === "true"

describe("which view a record opens in", () => {
  it("opens a model with a blocks or rich text field in Galley, with Blocks | Form tabs", async () => {
    const { container } = await open(PAGE)
    expect(selected(container, "blocks")).toBe(true)
    expect(tab(container, "form")).not.toBeNull()
    expect(tab(container, "canvas")).toBeNull()
    expect(container.querySelector("header [data-ui=tabs]")).not.toBeNull()
  })

  it("keeps a model with neither in the form, with no Blocks tab", async () => {
    const { container } = await open(PLAIN)
    expect(tab(container, "blocks")).toBeNull()
    expect(container.querySelector("header [role=tablist]")).toBeNull()
    expect(container.querySelector<HTMLInputElement>("[data-galley-document] #field-title")?.value).toBe("Home")
    expect(container.querySelector("header")).not.toBeNull()
  })

  it("switches between Blocks and Form from the tabs", async () => {
    const { container } = await open(PAGE)
    await act(async () => tab(container, "form")?.click())
    expect(search).toContain("view=form")
    expect(selected(container, "form")).toBe(true)
    expect(container.querySelector("[data-galley-document] #field-summary")).not.toBeNull()
    await act(async () => tab(container, "blocks")?.click())
    expect(selected(container, "blocks")).toBe(true)
    expect(container.querySelector("[data-galley-document] #field-summary")).toBeNull()
  })
})

describe("the page", () => {
  it("edits the title through a heading input that says Add title when empty", async () => {
    const { container } = await open(PAGE)
    const title = container.querySelector<HTMLInputElement>("form #field-title")
    expect(title?.value).toBe("Home")
    await typeIntoField(container, "title", "Welcome")
    expect(container.querySelector<HTMLInputElement>("form #field-title")?.value).toBe("Welcome")
    await typeIntoField(container, "title", "")
    expect(container.querySelector<HTMLInputElement>("form #field-title")?.placeholder).toBe("Add title")
  })

  it("holds the blocks and rich text fields in the document column, labelled, and the others in the Record tab", async () => {
    const { container } = await open(PAGE)
    const page = container.querySelector("form")
    const side = container.querySelector("aside")
    expect(page?.querySelector("[data-block-frame]")).not.toBeNull()
    expect(page?.querySelector('label[for="field-body"]')?.textContent).toBe("Body")
    expect(page?.querySelector('label[for="field-notes"]')?.textContent).toBe("Notes")
    expect(page?.querySelector("#field-summary")).toBeNull()
    expect(side?.querySelector<HTMLInputElement>("#field-summary")?.value).toBe("Hi")
    expect(side?.querySelector("#field-title")).toBeNull()
  })

  it("reads as a page: the title is very large, the first field has no label, a later one has a quiet divider", async () => {
    const { container } = await open(PAGE)
    expect(container.querySelector("form #field-title")?.className).toContain("text-5xl")
    // A line box as tall as the type clipped the tails of g, y and p inside the input.
    expect(container.querySelector("form #field-title")?.className).toContain("leading-[1.25]")
    const first = container.querySelector('[data-document-field="body"]')
    const later = container.querySelector('[data-document-field="notes"]')
    expect(first?.querySelector(":scope > [aria-hidden=true]")).toBeNull()
    expect(first?.querySelector("label")?.className).toContain("sr-only")
    expect(later?.querySelector(":scope > [aria-hidden=true]")?.textContent).toBe("Notes")
    expect(later?.querySelector("label")?.className).toContain("sr-only")
  })

  it("saves from the top bar through the same save as the form", async () => {
    const { container } = await open(PAGE)
    await typeIntoField(container, "title", "Welcome")
    const bar = container.querySelector("header")
    if (bar === null) throw new Error("no top bar")
    await act(async () => button(bar, "Save").click())
    await settle(8)
    expect(writes.map((w) => w.method)).toEqual(["PATCH"])
    expect(JSON.parse(writes[0]?.body ?? "{}")).toMatchObject({ title: "Welcome" })
  })
})

describe("the top bar", () => {
  it("adds a block from the + button, names the record in a pill and hides the sidebar", async () => {
    const { container } = await open(PAGE)
    const bar = container.querySelector("header")
    if (bar === null) throw new Error("no top bar")
    expect(bar.querySelector("[data-galley-title]")?.textContent).toContain("Home")
    await act(async () => button(bar, "Add block").click())
    expect(document.querySelector('[data-ui="dialog"]')?.getAttribute("aria-label")).toBe("Add block")
    await act(async () => button(document.body, "Cancel").click())
    const dock = (): boolean => container.querySelector("[data-galley-sidebar]")?.classList.contains("hidden") === false
    expect(dock()).toBe(true)
    await act(async () => button(bar, "Hide sidebar").click())
    expect(dock()).toBe(false)
    // Closed, not gone: a slug or derived field in it keeps following what is typed on the page.
    expect(container.querySelector("aside #field-summary")).not.toBeNull()
    await act(async () => button(bar, "Show sidebar").click())
    expect(dock()).toBe(true)
  })
})

describe("the path of the selected block", () => {
  const crumbs = (c: ParentNode): string | undefined => c.querySelector("[data-galley-path]")?.textContent ?? undefined

  it("names the page alone until a block is selected, then the page and the block", async () => {
    const { container } = await open(PAGE)
    expect(crumbs(container)).toBe("Page")
    await act(async () => container.querySelector<HTMLElement>("[data-block-frame]")?.click())
    expect(crumbs(container)).toBe("Page / Prose")
  })
})

describe("Studio's own menu", () => {
  async function studio(): Promise<Mounted> {
    const view = await mount(
      <MemoryRouter initialEntries={[`/models/page/${ID}`]}>
        <StudioCore config={testConfig({ models: [PAGE] })} client={CLIENT} />
      </MemoryRouter>,
    )
    await settle(10)
    return view
  }
  const menu = (): Element | null => document.querySelector("aside[aria-label='Studio navigation']")

  it("is hidden on every surface, the form included", async () => {
    const { container } = await studio()
    expect(container.querySelector("header [data-ui=tabs]")).not.toBeNull()
    expect(menu()).toBeNull()
    await act(async () => tab(container, "form")?.click())
    expect(selected(container, "form")).toBe(true)
    expect(menu()).toBeNull()
  })
})

describe("the docked sidebar", () => {
  it("is part of the frame: a bordered column beside a document that scrolls on its own, with no card around the sidebar", async () => {
    const { container } = await open(PAGE)
    const dock = container.querySelector("[data-galley-sidebar]")
    expect(dock?.className).toContain("border-l")
    expect(dock?.className).toContain("overflow-y-auto")
    expect(container.querySelector("[data-galley-document]")?.className).toContain("overflow-y-auto")
  })

  // An absolutely placed child, such as a screen reader label, is laid out against its nearest
  // positioned ancestor. A scrolling column that is not positioned lets it escape, and the page
  // itself grows a third scroll bar.
  it("keeps every absolutely placed child inside its own scrolling column", async () => {
    const { container } = await open(PAGE)
    for (const pane of ["[data-galley-document]", "[data-galley-sidebar]"]) {
      const classes = container.querySelector(pane)?.className.split(" ") ?? []
      expect(classes.some((c) => c === "relative" || c === "absolute"), pane).toBe(true)
    }
  })
})

describe("the Studio menu button", () => {
  it("is the first thing in the top bar and asks for the menu to slide in", async () => {
    const { container } = await open(PAGE)
    const first = container.querySelector("header button")
    expect(first?.getAttribute("aria-label")).toBe("Open Studio menu")
    expect(first?.querySelector("svg")).not.toBeNull()
  })
})

describe("the top bar on a narrow window", () => {
  const classesOf = (el: Element | null | undefined): string[] => el?.className.split(" ") ?? []

  it("hides the record's name pill and the model's name, and offers the views as a select", async () => {
    const { container } = await open(PAGE)
    expect(classesOf(container.querySelector("[data-galley-title]"))).toEqual(expect.arrayContaining(["hidden", "lg:inline-flex"]))
    expect(classesOf(container.querySelector("header a span:last-child"))).toContain("max-sm:sr-only")
    const select = container.querySelector<HTMLSelectElement>('header select[aria-label="Editing view"]')
    expect(classesOf(select)).toContain("md:hidden")
    expect(classesOf(container.querySelector("header [data-ui=tabs]")?.parentElement)).toEqual(expect.arrayContaining(["hidden", "md:block"]))
    await act(async () => {
      if (select === null) return
      select.value = "form"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(search).toContain("view=form")
  })

  it("lays the docked sidebar over the whole width below lg", async () => {
    const { container } = await open(PAGE)
    const dock = container.querySelector("[data-galley-sidebar]")
    expect(classesOf(dock)).toEqual(expect.arrayContaining(["absolute", "inset-0", "lg:relative", "lg:w-80"]))
    expect(classesOf(dock?.parentElement)).toContain("relative")
  })

  it("starts with the sidebar closed where it would cover the page", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 1023px)" }))
    const { container } = await open(PAGE)
    expect(classesOf(container.querySelector("[data-galley-sidebar]"))).toContain("hidden")
    expect(button(container.querySelector("header") ?? container, "Show sidebar")).toBeTruthy()
  })
})

describe("the form", () => {
  // A blocks or rich text field draws no input of its own id, so its label stands for it.
  const MAIN = ["#field-title", "#field-summary", 'label[for="field-body"]', 'label[for="field-notes"]']

  it("holds every main field in the Galley column, with none repeated in the sidebar", async () => {
    const { container } = await open(PAGE, "/?view=form")
    expect(container.querySelector("header")).not.toBeNull()
    for (const field of MAIN) {
      expect(container.querySelectorAll(field), field).toHaveLength(1)
      expect(container.querySelector(`[data-galley-document] form ${field}`), field).not.toBeNull()
      expect(container.querySelector(`aside ${field}`), field).toBeNull()
    }
    expect(container.querySelector("[data-galley-title]")?.textContent).toContain("Home")
    expect(container.querySelector('header [aria-label="Add block"]')).toBeNull()
  })

  it("shows the link in the sidebar without a second input for it", async () => {
    const slug = testField({ name: "slug", label: "Slug", widget: "slug" })
    const { container } = await open({ ...PAGE, fields: [idField, titleField, slug] })
    const link = container.querySelector('[data-summary-row="Link"]')
    expect(link?.textContent).toContain("Link")
    expect(link?.querySelector("input, button")).toBeNull()
    expect(container.querySelectorAll("#field-slug")).toHaveLength(1)
  })
})
