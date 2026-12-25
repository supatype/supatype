// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockMoveMessage } from "@supatype/client/bindings"
import { EditView } from "../src/views/EditView.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { AdminConfig, ModelConfig } from "../src/config.js"
import { button, testClient, testConfig, testField, testModel } from "./support.js"
import { np } from "./support-nested-blocks.js"

/**
 * A record whose model has a preview link opens Galley on the site's own page, with one
 * Page | Blocks | Form switch kept as `?view=` and `?pane=`. Without one the switch is
 * Blocks | Form. An old `?view=canvas` link opens Galley on the page.
 */

const BLOCK_TYPES = [
  { name: "hero", label: "Hero", icon: "megaphone", fields: [testField({ name: "heading", label: "Heading" })] },
  { name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] },
]
const ID = "00000000-0000-4000-8000-000000000001"
const idField = testField({ name: "id", widget: "uuid", readOnly: true })
const titleField = testField({ name: "title", label: "Title" })
const bodyField = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
const PAGE_MODEL = testModel({ name: "Page", label: "Page", labelPlural: "Pages", tableName: "page", fields: [idField, titleField, bodyField], listColumns: ["title"] })
const PLAIN_MODEL = testModel({ name: "Note", label: "Note", labelPlural: "Notes", tableName: "note", fields: [idField, titleField], listColumns: ["title"] })
const ROW = { id: ID, title: "Home", body: [{ type: "hero", data: { heading: "A" } }, { type: "prose", data: { text: "B" } }] }
const PERMISSIONS = { read: true, write: true }

const EN: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }, { code: "de", label: "Deutsch" }], setLocale: () => {} }
const DE: LocaleState = { ...EN, currentLocale: "de" }

let container: HTMLDivElement
let root: Root
let search = ""

function Probe(): null {
  search = useLocation().search
  return null
}

function serve(row: Record<string, unknown>): void {
  vi.stubGlobal("fetch", async (input: string) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: PERMISSIONS })
    return Response.json(row)
  })
}

interface Open {
  model?: ModelConfig
  /** Open the create screen: no record id. */
  create?: boolean
  url?: string
  previewUrl?: string | null
  locale?: LocaleState
}

function ui({ model = PAGE_MODEL, create = false, url = "/", previewUrl = "https://app.example.com/home", locale = EN }: Open): React.ReactElement {
  const livePreview: AdminConfig["livePreview"] = previewUrl === null ? {} : { [model.name]: previewUrl.includes("{") ? { urlPattern: previewUrl } : { url: previewUrl } }
  return (
    <MemoryRouter initialEntries={[url]}>
      <Probe />
      <AdminConfigContext.Provider value={testConfig({ models: [model], livePreview })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <LocaleContext.Provider value={locale}>
            <EditView model={model} {...(!create && { recordId: ID })} onNavigate={() => {}} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>
  )
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}

async function open(options: Open = {}): Promise<void> {
  await act(async () => root.render(ui(options)))
  await settle()
}

const frame = (): HTMLIFrameElement | null => container.querySelector<HTMLIFrameElement>('iframe[title="Your page"]')
const tab = (name: string): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[role=tab][data-tab="${name}"]`)!
const titleInput = (): HTMLInputElement | null => container.querySelector<HTMLInputElement>("#field-title")

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  serve(ROW)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const selected = (name: string): boolean => tab(name)?.getAttribute("aria-selected") === "true"
const switches = (): string[][] => Array.from(container.querySelectorAll("[role=tablist]:not([aria-label=Sidebar])"), (list) => Array.from(list.querySelectorAll("[role=tab]"), (t) => t.textContent ?? ""))
const click = async (name: string): Promise<void> => { await act(async () => tab(name).click()) }
const fromPage = async (data: unknown): Promise<void> => {
  const source = frame()?.contentWindow
  if (!source) throw new Error("no frame")
  const event = Object.assign(new Event("message"), { data, origin: "https://app.example.com", source })
  await act(async () => { window.dispatchEvent(event) })
}
const blockTexts = (): string[] => Array.from(container.querySelectorAll<HTMLInputElement>("[data-block-frame] input")).map((el) => el.value)

describe("what a record opens in", () => {
  it("opens a record with a preview link in Galley on the site's page", async () => {
    await open()
    expect(selected("page")).toBe(true)
    expect(frame()?.getAttribute("src")).toBe("https://app.example.com/home")
    expect(container.querySelector("[data-block-frame]")).toBeNull()
  })

  it("offers one switch of three, Page, Blocks and Form, with a preview link", async () => {
    await open()
    expect(switches()).toEqual([["Page", "Blocks", "Form"]])
    await click("form")
    expect(switches()).toEqual([["Page", "Blocks", "Form"]])
  })

  it("offers Blocks and Form without a preview link", async () => {
    await open({ previewUrl: null })
    expect(switches()).toEqual([["Blocks", "Form"]])
    expect(selected("blocks")).toBe(true)
    await click("form")
    expect(switches()).toEqual([["Blocks", "Form"]])
  })

  it("keeps an old ?view=galley&pane=blocks link on the blocks", async () => {
    await open({ url: "/?view=galley&pane=blocks" })
    expect(selected("blocks")).toBe(true)
    expect(frame()).toBeNull()
  })

  it("opens an old ?view=canvas link in Galley on the page", async () => {
    await open({ url: "/?view=canvas" })
    expect(selected("page")).toBe(true)
    expect(frame()).not.toBeNull()
  })

  it("shows the blocks only when no page is configured, with no Page tab", async () => {
    await open({ previewUrl: null, url: "/?view=canvas" })
    expect(frame()).toBeNull()
    expect(tab("page")).toBeNull()
    expect(selected("blocks")).toBe(true)
    expect(container.querySelectorAll("[data-block-frame]")).toHaveLength(2)
    expect(titleInput()).not.toBeNull()
  })

  it("opens a model with no blocks field in the form, with no switch", async () => {
    serve({ id: ID, title: "Note" })
    await open({ model: PLAIN_MODEL })
    expect(frame()).toBeNull()
    expect(container.querySelector('header [role=tablist]')).toBeNull()
    expect(titleInput()?.value).toBe("Note")
  })

  it("lets ?view=form win over the default", async () => {
    await open({ url: "/?view=form" })
    expect(frame()).toBeNull()
    expect(selected("form")).toBe(true)
    expect(container.querySelectorAll("[data-block-frame]")).toHaveLength(2)
  })

  it("shows a create screen's blocks, whatever the URL says", async () => {
    await open({ create: true, url: "/?view=canvas&pane=page" })
    expect(frame()).toBeNull()
    expect(tab("page")).toBeNull()
    expect(selected("blocks")).toBe(true)
  })
})

describe("the Page | Blocks | Form switch", () => {
  it("goes from the form straight to either of Galley's panes", async () => {
    await open({ url: "/?view=form" })
    await click("blocks")
    expect(search).toContain("view=galley")
    expect(search).toContain("pane=blocks")
    expect(selected("blocks")).toBe(true)
    await click("form")
    await click("page")
    expect(search).toContain("view=galley")
    expect(search).toContain("pane=page")
    expect(frame()).not.toBeNull()
  })

  it("writes the pane into the URL beside the locale and swaps what Galley shows", async () => {
    await open({ url: "/?locale=de", locale: DE })
    await click("blocks")
    expect(search).toContain("pane=blocks")
    expect(search).toContain("locale=de")
    expect(frame()).toBeNull()
    expect(container.querySelectorAll("[data-block-frame]")).toHaveLength(2)
    await click("page")
    expect(search).toContain("pane=page")
    expect(frame()).not.toBeNull()
  })

  it("offers the top bar's plus for the blocks only: the page has its own", async () => {
    await open()
    expect(container.querySelector('header [aria-label="Add block"]')).toBeNull()
    await click("blocks")
    expect(container.querySelector('header [aria-label="Add block"]')).not.toBeNull()
  })

  it("is the same form: what the page changed shows in the blocks and the form", async () => {
    await open()
    await fromPage(blockMoveMessage("body", np(0), np(1)))
    expect(button(container, "Save")).toBeDefined()
    await click("blocks")
    expect(blockTexts()).toEqual(["B", "A"])
    await click("form")
    expect(blockTexts()).toEqual(["B", "A"])
  })
})

describe("languages", () => {
  it("points the frame at the other language's page when the language changes", async () => {
    await open({ previewUrl: "https://app.example.com/{locale}/home" })
    expect(frame()?.getAttribute("src")).toBe("https://app.example.com/en/home")
    await open({ previewUrl: "https://app.example.com/{locale}/home", locale: DE })
    expect(frame()?.getAttribute("src")).toBe("https://app.example.com/de/home")
  })
})
