// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { VersionHistory } from "../src/views/VersionHistory.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { ModelConfig } from "../src/config.js"
import { act, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"
import { renderBrowser } from "./data-browser-support.js"

isolateEachTest()

const HERO = { name: "hero", label: "Hero", preview: { title: "heading" }, fields: [testField({ name: "heading", label: "Heading" })] }
const BODY = testField({ name: "body", label: "Body", widget: "richtext", options: { blockTypes: [HERO] } })
const SECTIONS = testField({ name: "sections", label: "Sections", widget: "blocks", options: { blockTypes: [HERO] } })

const para = (text: string) => ({ type: "paragraph", version: 1, children: [{ type: "text", version: 1, text }] })
const doc = (...children: unknown[]) => ({ root: { type: "root", version: 1, children } })
const heroBlock = (heading: string) => ({ type: "hero", data: { heading } })
const heroNode = (heading: string) => ({ type: "supatype-block", version: 1, block: heroBlock(heading) })

function column(name: string, udt: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { table_name: "message", table_schema: "public", column_name: name, udt_name: udt, is_nullable: "NO", column_default: null, is_primary: false, is_foreign_key: false, references_col: null, is_unique: false, row_count: 1, ...extra }
}

describe("the data tab", () => {
  const model = testModel({ name: "Message", tableName: "message", fields: [BODY, SECTIONS] })
  async function browse(): Promise<HTMLElement> {
    const browser = await renderBrowser({
      config: testConfig({ models: [model] }),
      columns: [column("id", "int8", { is_primary: true }), column("body", "jsonb"), column("sections", "jsonb")],
      rows: [{ id: 1, body: doc(para("Hello world"), heroNode("Big launch")), sections: [heroBlock("Intro"), heroBlock("Outro")] }],
    })
    return browser.container
  }

  it("shows rich text as its words with a chip per block, not as JSON", async () => {
    const container = await browse()
    expect(container.querySelector("[data-rich-text]")?.textContent).toBe("Hello world")
    expect(Array.from(container.querySelectorAll("[data-block-chip]")).map((c) => c.textContent)).toEqual(["Hero: Big launch"])
    expect(container.textContent).not.toContain("supatype-block")
  })

  it("shows a blocks column as a list of block names with their preview titles", async () => {
    const container = await browse()
    expect(Array.from(container.querySelectorAll("[data-block-line]")).map((l) => l.textContent)).toEqual(["Hero: Intro", "Hero: Outro"])
  })

  it("keeps the raw JSON one click away, and back", async () => {
    const container = await browse()
    const json = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-ui="text-link"]')).find((b) => b.textContent === "JSON")
    if (json === undefined) throw new Error("no JSON link")
    await act(() => { json.click() })
    expect(container.querySelector("[data-rich-text]")).toBeNull()
    expect(container.textContent).toContain("children")
    const summary = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-ui="text-link"]')).find((b) => b.textContent === "Summary")
    await act(() => { summary?.click() })
    expect(container.querySelector("[data-rich-text]")?.textContent).toBe("Hello world")
  })
})

describe("the version diff", () => {
  const model: ModelConfig = testModel({
    name: "Page",
    label: "Page",
    tableName: "page",
    fields: [BODY, SECTIONS],
    versions: { drafts: true, keep: 20, versionsTable: "page_versions", localizedColumns: [] },
  })
  const LOCALE: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => {} }
  const version = (n: number, data: Record<string, unknown>) => ({ id: `s${n}`, version: n, status: "draft", created_at: "2026-12-10T10:00:00Z", created_by: null, data, published_locales: {}, scheduled_locales: {} })

  async function compare(): Promise<HTMLElement> {
    vi.stubGlobal("fetch", async () => Response.json([
      version(2, { body: doc(para("Two"), heroNode("New")), sections: [heroBlock("B"), heroBlock("A"), heroBlock("C")] }),
      version(1, { body: doc(para("One")), sections: [heroBlock("A"), heroBlock("B")] }),
    ]))
    const view = await mount(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <LocaleContext.Provider value={LOCALE}>
          <VersionHistory model={model} recordId="p1" onNavigate={() => {}} />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>,
    )
    await settle()
    const row = Array.from(view.container.querySelectorAll<HTMLElement>("tbody tr")).find((tr) => tr.textContent?.includes("v1"))
    await act(() => { row?.click() })
    return view.container
  }

  it("lists added, moved and edited blocks and the text change", async () => {
    const container = await compare()
    const changes = Array.from(container.querySelectorAll("[data-block-change]")).map((c) => c.getAttribute("data-block-change"))
    expect(changes).toContain("added")
    expect(changes).toContain("moved")
    expect(container.textContent).toContain("Text:")
    expect(container.textContent).toContain("One")
    expect(container.textContent).toContain("Two")
  })

  it("keeps the raw JSON of both sides one click away", async () => {
    const container = await compare()
    const links = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-ui="text-link"]')).filter((b) => b.textContent === "JSON")
    expect(links).toHaveLength(2)
    await act(() => { for (const link of links) link.click() })
    expect(container.textContent).toContain("supatype-block")
    expect(container.querySelector("[data-block-change]")).toBeNull()
  })
})
