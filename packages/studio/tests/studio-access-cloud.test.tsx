// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { PlatformCtx } from "../src/hooks/usePlatform.js"
import { mockConfig } from "../src/fixtures/mockConfig.js"
import { AuthManagement } from "../src/views/AuthManagement.js"
import { Settings } from "../src/views/Settings.js"
import { StudioAccess } from "../src/views/StudioAccess.js"
import { act, isolateEachTest, mount, settle, testClient } from "./support.js"

/**
 * On Cloud, Studio access comes from the organisation role and a project may only lower it for
 * its own members. The Users page lists the app's own users, whom Cloud cannot grant anything,
 * so the column is absent there and a per-member view under Settings takes its place.
 */

isolateEachTest()

const CLOUD_BASE = "https://api.cloud.test/projects/acme"
const CLOUD_CLIENT = testClient({ url: `${CLOUD_BASE}/proxy`, token: "t" })
const SELF_CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const CLOUD = { platformUrl: "https://api.cloud.test", projectRef: "acme" }

const ME = "u-me"
const REFUSAL = "Studio access can only be lowered, not raised, for this project"

interface Member { userId: string; email: string; orgRole: string; projectRole: string | null; effectiveRole: string | null }
const member = (userId: string, orgRole: string, projectRole: string | null = null): Member => ({
  userId, email: `${userId}@example.com`, orgRole, projectRole, effectiveRole: orgRole === "billing" ? null : (projectRole ?? orgRole),
})
const MEMBERS = [member("u-owner", "owner"), member(ME, "admin"), member("u-dev", "developer"), member("u-bill", "billing"), member("u-ed", "editor", "viewer")]

interface Call { url: string; method: string; body: string | null }
let calls: Call[] = []

function serve(opts: { canManage?: boolean; refuse?: boolean; role?: string } = {}): void {
  calls = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : null })
    if (url.endsWith("/studio/auth/verify")) {
      return Response.json({ sub: ME, role: opts.role ?? "admin", mode: "self", permissions: { manageMembers: true, administer: true } })
    }
    if (url.endsWith("/studio-access")) return Response.json({ data: { canManage: opts.canManage ?? true, members: MEMBERS } })
    if (url.includes("/studio-members/") && method !== "GET") {
      return opts.refuse === true ? Response.json({ message: REFUSAL }, { status: 403 }) : Response.json({ data: {} })
    }
    if (url.includes("/auth/v1/admin/users")) return Response.json({ users: [{ id: "app-1", email: "app@example.com", user_metadata: {}, identities: [], created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z" }], aud: "authenticated" })
    return Response.json({ rows: [], members: [], roles: [] })
  })
}

function inCloud(ui: React.ReactElement): React.ReactElement {
  return (
    <MemoryRouter>
      <AdminConfigContext.Provider value={mockConfig}>
        <PlatformCtx.Provider value={CLOUD}>
          <AdminClientContext.Provider value={CLOUD_CLIENT}>{ui}</AdminClientContext.Provider>
        </PlatformCtx.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>
  )
}

function inSelfHost(ui: React.ReactElement): React.ReactElement {
  return (
    <MemoryRouter>
      <AdminConfigContext.Provider value={mockConfig}>
        <AdminClientContext.Provider value={SELF_CLIENT}>{ui}</AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>
  )
}

function rowOf(container: HTMLElement, userId: string): HTMLElement {
  const row = Array.from(container.querySelectorAll("tr")).find((r) => r.textContent?.includes(`${userId}@example.com`))
  if (!row) throw new Error(`no row for ${userId}`)
  return row
}

function pickerOf(container: HTMLElement, userId: string): HTMLSelectElement | null {
  return rowOf(container, userId).querySelector("select")
}

async function choose(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
  if (!setter) throw new Error("no value setter")
  await act(() => {
    setter.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await settle()
}

const headers = (c: HTMLElement): string[] => Array.from(c.querySelectorAll("th")).map((th) => th.textContent ?? "")
const optionTexts = (select: HTMLSelectElement | null): string[] => Array.from(select?.options ?? []).map((o) => o.text)
const writes = (): Call[] => calls.filter((c) => c.method !== "GET" && c.url.includes("/studio-members/"))

describe("Users page", () => {
  it("has no Studio access column on Cloud, and says where it went", async () => {
    serve()
    const view = await mount(inCloud(<AuthManagement />))
    await settle()
    expect(view.container.textContent).toContain("app@example.com")
    expect(headers(view.container)).not.toContain("Studio access")
    expect(view.container.textContent).toContain("managed per organisation member")
    expect(view.container.querySelector("a[href='/settings']")).not.toBeNull()
  })

  it("keeps the Studio access column on self-host", async () => {
    serve()
    const view = await mount(inSelfHost(<AuthManagement />))
    await settle()
    expect(view.container.textContent).toContain("app@example.com")
    expect(headers(view.container)).toContain("Studio access")
    expect(view.container.textContent).not.toContain("managed per organisation member")
  })
})

describe("Settings tabs", () => {
  const tabLabels = (c: HTMLElement): string[] => Array.from(c.querySelectorAll("[role=tab]")).map((t) => t.textContent ?? "")

  it("offers a Studio access tab on Cloud only", async () => {
    serve()
    const cloud = await mount(inCloud(<Settings />))
    await settle()
    expect(tabLabels(cloud.container)).toContain("Studio access")
    const selfHost = await mount(inSelfHost(<Settings />))
    await settle()
    expect(tabLabels(selfHost.container)).not.toContain("Studio access")
  })
})

describe("Studio access view", () => {
  it("offers 'Same as org role' and only roles below the org role", async () => {
    serve()
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    expect(optionTexts(pickerOf(view.container, "u-dev"))).toEqual(["Same as org role", "editor", "viewer"])
    expect(optionTexts(pickerOf(view.container, "u-ed"))).toEqual(["Same as org role", "viewer"])
  })

  it("sends DELETE for 'Same as org role' and PATCH for a lower role", async () => {
    serve()
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    await choose(pickerOf(view.container, "u-dev")!, "viewer")
    expect(writes()).toEqual([{ url: `${CLOUD_BASE}/studio-members/u-dev`, method: "PATCH", body: JSON.stringify({ role: "viewer" }) }])
    await choose(pickerOf(view.container, "u-ed")!, "")
    expect(writes().at(-1)).toMatchObject({ url: `${CLOUD_BASE}/studio-members/u-ed`, method: "DELETE" })
  })

  it("shows owners, billing members and your own row read-only", async () => {
    serve()
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    for (const id of ["u-owner", ME, "u-bill"]) expect(pickerOf(view.container, id)).toBeNull()
    expect(rowOf(view.container, "u-bill").textContent).toContain("No Studio access")
    expect(rowOf(view.container, "u-owner").textContent).toContain("owner")
  })

  it("shows no pickers when the caller cannot manage", async () => {
    serve({ canManage: false })
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    expect(view.container.querySelectorAll("select")).toHaveLength(0)
    expect(rowOf(view.container, "u-dev").textContent).toContain("developer")
  })

  it("shows the server's refusal verbatim and leaves the picker on its old value", async () => {
    serve({ refuse: true })
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    await choose(pickerOf(view.container, "u-dev")!, "viewer")
    expect(view.container.textContent).toContain(REFUSAL)
    expect(pickerOf(view.container, "u-dev")!.value).toBe("")
  })

  it("reloads the list after a change", async () => {
    serve()
    const view = await mount(inCloud(<StudioAccess />))
    await settle()
    const before = calls.filter((c) => c.url.endsWith("/studio-access")).length
    await choose(pickerOf(view.container, "u-dev")!, "editor")
    expect(calls.filter((c) => c.url.endsWith("/studio-access")).length).toBe(before + 1)
  })
})
