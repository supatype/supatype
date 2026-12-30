// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { StudioCore } from "../src/StudioCore.js"
import { placeWithin, StudioPages, SubNav, SubNavItem } from "../src/index.js"
import type { AdminConfig } from "../src/config.js"
import { click, findButton, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"

/** Studio's own pages shown inside a host's page: every way on from one stays in the host's page. */

isolateEachTest()

const BASE = "/cloud/app"
const ID = "00000000-0000-4000-8000-000000000001"
const idField = testField({ name: "id", widget: "uuid", readOnly: true })
const title = testField({ name: "title", label: "Title" })
const PAGE = testModel({ name: "page", label: "Page", labelPlural: "Pages", tableName: "page", fields: [idField, title], listColumns: ["title"] })
const SITE = { name: "site", label: "Site settings", tableName: "site", apiPath: "/rest/v1/site", fields: [idField, title] }
const CONFIG = testConfig({ models: [PAGE], globals: [SITE] })
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const ROW = { id: ID, title: "Home" }
const FUNCTIONS = ["book", "remind"].map((name) => ({ name, invocations24h: 0, avgDurationMs: 0 }))

function answer(input: RequestInfo | URL): Response {
  const url = input instanceof Request ? input.url : String(input)
  if (url.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
  if (url.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true, administer: true, manageUsers: true } })
  if (url.includes("/functions/list")) return Response.json({ data: FUNCTIONS })
  if (url.includes("id=eq.")) return Response.json(ROW)
  return Response.json([ROW])
}
beforeEach(() => { vi.stubGlobal("fetch", async (input: RequestInfo | URL) => answer(input)) })

let at = ""
function Host(): React.ReactElement {
  at = useLocation().pathname
  return (
    <div data-host>
      <SubNav><SubNavItem active>Chat</SubNavItem></SubNav>
      {at !== BASE && <StudioPages base={BASE} />}
    </div>
  )
}

async function hostAt(path: string, config: AdminConfig = CONFIG): Promise<HTMLElement> {
  const extensions = { routes: [{ path: "cloud/app/*", element: <Host /> }] }
  const { container } = await mount(
    <MemoryRouter initialEntries={[`${BASE}${path}`]}><StudioCore config={config} client={CLIENT} extensions={extensions} /></MemoryRouter>,
  )
  await settle(10)
  return container
}

const row = (c: HTMLElement): string | undefined => c.querySelector('nav[aria-label="Sub-section navigation"]')?.textContent ?? undefined
const hosted = (c: HTMLElement): string => c.querySelector("[data-host]")?.textContent ?? ""

describe("placeWithin", () => {
  it.each([
    ["/models", "/cloud/app/content"],
    ["/models/page/1?view=form", "/cloud/app/content/page/1?view=form"],
    ["/data?table=page", "/cloud/app/data?table=page"],
    ["/authentication/users?user=1", "/cloud/app/users?user=1"],
    ["/edge-functions/book/logs", "/cloud/app/functions/book/logs"],
  ])("puts %s at %s", (path, place) => { expect(placeWithin(BASE, path)).toBe(place) })

  it.each(["/settings", "/database/tables", "/authentication/providers", "/modelsmith", "/data-lake"])("leaves %s, which is not shown there", (path) => {
    expect(placeWithin(BASE, path)).toBe(path)
  })
})

const page = (c: HTMLElement): string => c.querySelector("#studio-main")?.className ?? ""

describe("content inside a host's page", () => {
  it("gives an editor the page to its edges, and a list the usual padding and notice", async () => {
    const container = await hostAt(`/content/page/${ID}`)
    expect(page(container)).not.toContain("p-6")
    expect(container.textContent).not.toContain("Row Level Security does not apply")
    const list = await hostAt("/content/page")
    expect(page(list)).toContain("p-6")
  })

  it("offers the language of a list where there are several, and nothing where there is one", async () => {
    const locales = [{ code: "en", label: "English" }, { code: "fr", label: "French" }]
    const several = await hostAt("/content/page", testConfig({ models: [PAGE], locale: { locales, defaultLocale: "en" } }))
    expect(several.querySelector("[data-host] #st-locale-select")).not.toBeNull()
    expect((await hostAt("/content/page")).querySelector("[data-host] #st-locale-select")).toBeNull()
  })

  it("opens the first model, lists what else there is, and leaves out a developer's tabs", async () => {
    const container = await hostAt("/content")
    expect(at).toBe(`${BASE}/content/page`)
    expect(hosted(container)).toContain("Home")
    expect(row(container)).toBe("Chat")
    expect(container.textContent).not.toContain("GraphQL")
    await click(findButton(container, "Site settings"))
    expect(at).toBe(`${BASE}/content/globals/site`)
  })

  it("opens a record, and goes back to its list, with Studio's menus still there", async () => {
    const container = await hostAt("/content/page")
    await click(container.querySelector<HTMLElement>("[data-host] tbody tr"), 10)
    expect(at).toBe(`${BASE}/content/page/${ID}`)
    expect(row(container)).toBe("Chat")
    expect(container.querySelector('[aria-label="Open Studio menu"]')).toBeNull()
    const back = [...container.querySelectorAll<HTMLAnchorElement>("[data-host] a")].find((a) => a.textContent === "Pages")
    expect(back?.getAttribute("href")).toBe(`${BASE}/content/page`)
  })

  it("says so plainly when there is nothing yet, naming no command", async () => {
    const container = await hostAt("/content", testConfig({ models: [], globals: [] }))
    expect(hosted(container)).toContain("Nothing to edit yet")
    expect(container.textContent).not.toContain("supatype push")
  })
})

describe("functions inside a host's page", () => {
  it("opens the first, and moves between functions and their tabs in the page", async () => {
    const container = await hostAt("/functions")
    expect(at).toBe(`${BASE}/functions/book/invoke`)
    await click(findButton(container, "remind"))
    expect(at).toBe(`${BASE}/functions/remind/invoke`)
    await click(container.querySelector<HTMLElement>('[role=tab][data-tab="logs"]'))
    expect(at).toBe(`${BASE}/functions/remind/logs`)
  })
})

describe("an address inside the host's page that is no page", () => {
  it("goes to the host's own page", async () => {
    await hostAt("/nowhere")
    expect(at).toBe(BASE)
  })
})
