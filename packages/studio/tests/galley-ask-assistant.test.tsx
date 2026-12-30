// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockSelectMessage, readyMessage } from "@supatype/client/bindings"
import { StudioCore } from "../src/StudioCore.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { StudioAssistantContext } from "../src/hooks/useStudioAssistant.js"
import { EditView } from "../src/views/EditView.js"
import { ENGLISH } from "./support-galley.js"
import { asking, press } from "./dialog-support.js"
import type { StudioAssistant, StudioAssistantSubject } from "../src/index.js"
import type { AdminConfig } from "../src/config.js"
import { act, click, findButton, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel, typeIntoField } from "./support.js"

/**
 * A host may give Studio an assistant. Galley then offers it from its top bar, on every surface,
 * told what is open and which block is selected. Asking usually leaves the page, so over unsaved
 * edits it asks first, as the record switcher does. A host without one sees Galley as before.
 */

isolateEachTest()

const PROSE = { name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] }
const COLUMNS = { name: "columns", label: "Columns", fields: [testField({ name: "cells", label: "Cells", widget: "blocks", options: { blockTypes: [PROSE] } })] }
const BLOCK_TYPES = [PROSE, COLUMNS]
const ID = "00000000-0000-4000-8000-000000000001"
const idField = testField({ name: "id", widget: "uuid", readOnly: true })
const titleField = testField({ name: "title", label: "Title" })
const bodyField = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
const PAGE = testModel({ name: "page", label: "Page", labelPlural: "Pages", tableName: "page", fields: [idField, titleField, bodyField], listColumns: ["title"] })
const SETTINGS = { name: "site", label: "Site settings", tableName: "site", apiPath: "/rest/v1/site", fields: [idField, testField({ name: "tagline", label: "Tagline" })] }
const ROW = { id: ID, title: "Home", tagline: "Hi", body: [{ type: "prose", data: { text: "B" } }, { type: "columns", data: { cells: [{ type: "prose", data: { text: "C" } }] } }] }
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const CONFIG: AdminConfig = testConfig({ models: [PAGE], globals: [SETTINGS], livePreview: { page: { url: "https://app.example.com/home" } } })
const RECORD = `/models/page/${ID}`
const GLOBAL = "/models/globals/site"

let asked: StudioAssistantSubject[] = []
/** Holds a save's answer back until the test lets it go. */
let holdWrites: Promise<void> = Promise.resolve()

const HELPER: StudioAssistant = { label: "Ask Helper", ask: (subject) => { asked.push(subject) } }

beforeEach(() => {
  asked = []
  holdWrites = Promise.resolve()
  window.localStorage.clear()
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    if (init?.method === "PATCH" || init?.method === "POST") await holdWrites
    return Response.json(ROW)
  })
})

afterEach(() => { vi.unstubAllGlobals() })

async function studio(path: string, assistant: StudioAssistant | null = HELPER): Promise<HTMLElement> {
  const { container } = await mount(
    <MemoryRouter initialEntries={[path]}>
      <StudioCore config={CONFIG} client={CLIENT} {...(assistant !== null && { extensions: { assistant } })} />
    </MemoryRouter>,
  )
  await settle(10)
  return container
}

const askButton = (c: ParentNode): HTMLButtonElement | undefined => findButton(c, "Ask Helper")
const ask = (c: ParentNode): Promise<void> => click(askButton(c))
const surface = (c: ParentNode, name: string): Promise<void> => click(c.querySelector<HTMLElement>(`[role=tab][data-tab="${name}"]`))

async function fromPage(c: ParentNode, data: unknown): Promise<void> {
  const source = c.querySelector<HTMLIFrameElement>('iframe[title="Your page"]')?.contentWindow
  if (!source) throw new Error("no frame")
  const event = Object.assign(new Event("message"), { data, origin: "https://app.example.com", source })
  await act(async () => { window.dispatchEvent(event) })
  await settle(4)
}

describe("the assistant in Galley's top bar", () => {
  it("is offered on the page, the blocks and the form", async () => {
    const container = await studio(RECORD)
    for (const name of ["page", "blocks", "form"]) {
      await surface(container, name)
      expect(container.querySelector("header")?.textContent).toContain("Ask Helper")
    }
  })

  it("is not offered by a host that gives none", async () => {
    const container = await studio(RECORD, null)
    expect(container.querySelector("header")).not.toBeNull()
    expect(askButton(container)).toBeUndefined()
  })

  it("is told the record that is open", async () => {
    const container = await studio(RECORD)
    await ask(container)
    expect(asked).toEqual([{ kind: "record", model: "page", recordId: ID, title: "Home" }])
  })

  it("is told a global, which has no record id", async () => {
    const container = await studio(GLOBAL)
    await ask(container)
    expect(asked).toEqual([{ kind: "global", model: "site", title: "Site settings" }])
  })

  it("is told an unsaved record, with no id and no title yet", async () => {
    const container = await studio("/models/page/create")
    await ask(container)
    expect(asked).toEqual([{ kind: "record", model: "page" }])
  })

  it("is told the block selected in the document", async () => {
    const container = await studio(RECORD)
    await surface(container, "blocks")
    await click(container.querySelector<HTMLElement>("[data-block-frame]"))
    await ask(container)
    expect(asked.map((s) => s.block)).toEqual([{ field: "body", type: "prose", path: ["Prose"] }])
  })

  it("names the record's field for a block inside another block", async () => {
    const container = await studio(RECORD)
    await surface(container, "blocks")
    const inner = [...container.querySelectorAll<HTMLElement>("[data-block-frame] [data-block-frame]")]
    await click(inner[0])
    await ask(container)
    expect(asked.map((s) => s.block)).toEqual([{ field: "body", type: "prose", path: ["Columns", "Prose"] }])
  })

  it("is told the block selected on the page", async () => {
    const container = await studio(RECORD)
    await surface(container, "page")
    await fromPage(container, readyMessage(["live", "blocks"]))
    await fromPage(container, blockSelectMessage("body", [{ field: "body", index: 0 }]))
    await ask(container)
    expect(asked.map((s) => s.block)).toEqual([{ field: "body", type: "prose", path: ["Body", "Prose"] }])
  })
})

describe("a block picked from a list inside the sidebar", () => {
  it("is still named by the record's field", async () => {
    const container = await studio(RECORD)
    await surface(container, "page")
    await fromPage(container, readyMessage(["live", "blocks"]))
    await fromPage(container, blockSelectMessage("body", [{ field: "body", index: 1 }]))
    await click(container.querySelector<HTMLElement>("[data-galley-sidebar] [data-block-frame]"))
    await ask(container)
    expect(asked.map((s) => s.block?.field)).toEqual(["body"])
  })
})

describe("asking over unsaved edits", () => {
  it("asks first, and keeps what was typed on Cancel", async () => {
    const container = await studio(RECORD)
    await typeIntoField(container, "title", "Typed")
    await ask(container)
    expect(asking()).toContain("Leave without saving?")
    expect(asked).toEqual([])
    await press("Cancel")
    expect(asking()).toBeNull()
    expect(asked).toEqual([])
    expect(container.querySelector<HTMLInputElement>("#field-title")?.value).toBe("Typed")
  })

  it("asks the assistant once the writer says to leave", async () => {
    const container = await studio(RECORD)
    await typeIntoField(container, "title", "Typed")
    await ask(container)
    await press("Leave without saving")
    expect(asked.map((s) => s.title)).toEqual(["Typed"])
    expect(asking()).toBeNull()
  })

  it("goes straight there once the edit is saved", async () => {
    const container = await studio(RECORD)
    await typeIntoField(container, "title", "Typed")
    await press("Save", container)
    await ask(container)
    expect(asking()).toBeNull()
    expect(asked).toHaveLength(1)
  })

  it("still asks about what was typed while a save was in flight", async () => {
    const container = await studio(RECORD)
    let release = (): void => undefined
    await typeIntoField(container, "title", "First")
    holdWrites = new Promise((resolve) => { release = resolve })
    await press("Save", container)
    await typeIntoField(container, "title", "Second")
    await act(async () => { release() })
    await settle(8)
    await ask(container)
    expect(asking()).not.toBeNull()
    expect(asked).toEqual([])
  })

  it("still asks about what was typed on a global while its save was in flight", async () => {
    const container = await studio(GLOBAL)
    let release = (): void => undefined
    await typeIntoField(container, "tagline", "First")
    holdWrites = new Promise((resolve) => { release = resolve })
    await press("Save", container)
    await typeIntoField(container, "tagline", "Second")
    await act(async () => { release() })
    await settle(8)
    // The saved row answers with the old words; it must not replace the newer ones.
    expect(container.querySelector<HTMLInputElement>("#field-tagline")?.value).toBe("Second")
    await ask(container)
    expect(asking()).not.toBeNull()
    expect(asked).toEqual([])
  })

  it("asks first on a new record that holds typed content", async () => {
    const container = await studio("/models/page/create")
    await typeIntoField(container, "title", "New")
    await ask(container)
    expect(asking()).not.toBeNull()
    expect(asked).toEqual([])
  })

  it("asks first on a new record opened with a copy that was never saved", async () => {
    const { container } = await mount(
      <MemoryRouter>
        <AdminConfigContext.Provider value={CONFIG}>
          <AdminClientContext.Provider value={CLIENT}>
            <LocaleContext.Provider value={ENGLISH}>
              <StudioAssistantContext.Provider value={HELPER}>
                <EditView model={PAGE} draft={{ values: { title: "Copy" }, fieldErrors: {} }} onNavigate={() => {}} />
              </StudioAssistantContext.Provider>
            </LocaleContext.Provider>
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </MemoryRouter>,
    )
    await settle(10)
    await ask(container)
    expect(asking()).not.toBeNull()
    expect(asked).toEqual([])
  })

  it("asks first on a global, and not once it is saved", async () => {
    const container = await studio(GLOBAL)
    await typeIntoField(container, "tagline", "Typed")
    await ask(container)
    expect(asking()).not.toBeNull()
    await press("Cancel")
    await press("Save", container)
    await ask(container)
    expect(asking()).toBeNull()
    expect(asked).toHaveLength(1)
  })
})
