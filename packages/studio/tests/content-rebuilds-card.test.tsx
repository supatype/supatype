// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { SITE_REBUILD_STATUSES, type SiteRebuildListing, type SiteRebuildRow, type SiteRebuildStatus } from "@supatype/shared"
import { ContentRebuildsCard } from "../src/components/static-site/ContentRebuildsCard.js"
import { clientSiteRebuildsApi, REBUILD_STATUS_LABEL, type SiteRebuildsApi } from "../src/lib/site-rebuilds.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { ClientContentRebuilds } from "../src/components/static-site/ContentRebuildsCard.js"
import { siteRebuildOffered, siteRebuildSetupOffered } from "../src/lib/capability-offers.js"
import { act, button, findButton, isolateEachTest, mount, settle, testClient } from "./support.js"

/**
 * The Content rebuilds card: one badge per status, the state notices, and "Rebuild now" asking the
 * host's api. The client api talks to the project server's `/admin/site-rebuilds`.
 */

const ID = "0f9c2c1e-6a1b-4f43-9d1e-2b6f3c1d8a77"
const row = (over: Partial<SiteRebuildRow> = {}): SiteRebuildRow => ({
  id: ID, status: "pending", reason: "changes", sites: "all", changes: { Post: { insert: 3, update: 1, delete: 0 } }, scheduled: 0,
  firstChangeAt: "2026-12-13T10:00:00Z", lastChangeAt: "2026-12-13T10:00:41Z", heldUntil: null, attempts: 0, sentAt: null,
  targetStatus: null, error: null, deploymentVersion: null, deployedAt: null, requestedBy: null, createdAt: "2026-12-13T10:00:00Z", ...over,
})
const listing = (rebuilds: SiteRebuildRow[], state: Partial<SiteRebuildListing["state"]> = {}): SiteRebuildListing => ({
  state: { target: { kind: "github", repo: "acme/site" }, watching: ["Post"], paused: false, nextVisibleAt: null, limitPerHour: 0, ...state },
  rebuilds,
})

function fakeApi(data: SiteRebuildListing): SiteRebuildsApi & { started: number } {
  const api = { started: 0, list: async () => data, rebuildNow: async () => { api.started += 1; return row({ status: "pending", reason: "manual" }) } }
  return api
}

isolateEachTest()

async function show(api: SiteRebuildsApi): Promise<HTMLElement> {
  const view = await mount(<ContentRebuildsCard api={api} />)
  await settle()
  return view.container
}
const textOf = (el: HTMLElement): string => el.textContent ?? ""

describe("the rebuild list", () => {
  it.each(SITE_REBUILD_STATUSES)("renders a %s rebuild with its label and what changed", async (status: SiteRebuildStatus) => {
    const text = textOf(await show(fakeApi(listing([row({ status, deploymentVersion: status === "deployed" ? "v12" : null })]))))
    expect(text).toContain(REBUILD_STATUS_LABEL[status])
    expect(text).toContain("Post +3 ~1")
    if (status === "deployed") {
      expect(text).toContain("Deployed")
      expect(text).toContain("v12")
    }
  })

  it("shows the target, the models watched and a failure's reason", async () => {
    const text = textOf(await show(fakeApi(listing([row({ status: "failed", error: "HTTP 404" })]))))
    expect(text).toContain("GitHub acme/site")
    expect(text).toContain("Watching: Post")
    expect(text).toContain("HTTP 404")
  })

  it("shows a webhook target by its host only, and by the variable name when the URL is read from the environment", async () => {
    const literal = textOf(await show(fakeApi(listing([], { target: { kind: "webhook", host: "api.netlify.com" } }))))
    expect(literal).toContain("Webhook api.netlify.com")
    const fromEnv = textOf(await show(fakeApi(listing([], { target: { kind: "webhook", host: "api.vercel.com", urlEnv: "BUILD_HOOK" } }))))
    expect(fromEnv).toContain("Webhook api.vercel.com (from env BUILD_HOOK)")
    const unresolved = textOf(await show(fakeApi(listing([], { target: { kind: "webhook", urlEnv: "BUILD_HOOK" } }))))
    expect(unresolved).toContain("Webhook (from env BUILD_HOOK)")
    const supatype = textOf(await show(fakeApi(listing([], { target: { kind: "supatype" } }))))
    expect(supatype).toContain("Target: Supatype.")
  })

  it("says so when there are none", async () => {
    expect(textOf(await show(fakeApi(listing([]))))).toContain("No rebuilds yet.")
  })

  it("explains a missing target, no watched model and a pause, and offers no button without a target", async () => {
    const noTarget = await show(fakeApi(listing([], { target: null })))
    expect(textOf(noTarget)).toContain("No build target is set")
    expect(button(noTarget, "Rebuild now").disabled).toBe(true)
    expect(textOf(await show(fakeApi(listing([], { watching: [] }))))).toContain("No model rebuilds the site yet")
    expect(textOf(await show(fakeApi(listing([], { paused: true }))))).toContain("paused after repeated failures")
  })

  it("reports a refused list instead of an empty one", async () => {
    const api: SiteRebuildsApi = { list: async () => { throw new Error("Could not list rebuilds (HTTP 403)") }, rebuildNow: async () => row() }
    const text = textOf(await show(api))
    expect(text).toContain("HTTP 403")
    expect(text).not.toContain("No rebuilds yet.")
  })
})

describe("Rebuild now", () => {
  it("asks the host to rebuild, once", async () => {
    const api = fakeApi(listing([]))
    const container = await show(api)
    await act(() => { button(container, "Rebuild now").click() })
    await settle()
    expect(api.started).toBe(1)
  })

  it("shows the refusal when the server says no", async () => {
    const api: SiteRebuildsApi = { list: async () => listing([]), rebuildNow: async () => { throw new Error("Could not start a rebuild (HTTP 403): forbidden") } }
    const container = await show(api)
    await act(() => { button(container, "Rebuild now").click() })
    await settle()
    expect(textOf(container)).toContain("HTTP 403")
  })
})

describe("who may press Rebuild now", () => {
  it("hides the button for a role that may not, and says why", async () => {
    const view = await mount(<ContentRebuildsCard api={fakeApi(listing([]))} mayRebuild={false} />)
    await settle()
    expect(findButton(view.container, "Rebuild now")).toBeUndefined()
    expect(textOf(view.container)).toContain("Your Studio role can't rebuild the site.")
  })

  it("keeps the button when the host says nothing", async () => {
    expect(button(await show(fakeApi(listing([]))), "Rebuild now").disabled).toBe(false)
  })

  it("follows the matrix: deploy or write may rebuild, only deploy may test and resume", () => {
    const role = (permissions: Record<string, boolean>) => ({ role: "x", permissions })
    expect(siteRebuildOffered(role({ deploy: true, write: true }))).toBe(true)
    expect(siteRebuildOffered(role({ write: true }))).toBe(true)
    expect(siteRebuildOffered(role({ read: true }))).toBe(false)
    expect(siteRebuildSetupOffered(role({ write: true }))).toBe(false)
    expect(siteRebuildSetupOffered(role({ deploy: true }))).toBe(true)
    expect(siteRebuildOffered({ role: null, permissions: {} })).toBe(true)
  })

  it.each([
    ["viewer", { read: true }, false],
    ["editor", { write: true }, true],
    ["developer", { write: true, deploy: true }, true],
  ])("on self-host the %s role's verify answer decides", async (role, permissions, shown) => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith("/studio/auth/verify")) return Response.json({ sub: "u1", role, permissions })
      return Response.json({ data: listing([]) })
    })
    const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
    const view = await mount(<AdminClientContext.Provider value={client}><ClientContentRebuilds /></AdminClientContext.Provider>)
    await settle()
    expect(findButton(view.container, "Rebuild now") !== undefined).toBe(shown)
  })
})

describe("clientSiteRebuildsApi", () => {
  const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token", serviceRoleKey: "service" })

  it("lists from, and posts to, the project server's /admin/site-rebuilds", async () => {
    const calls: Array<{ method: string; url: string }> = []
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ method: init?.method ?? "GET", url })
      return Response.json({ data: init?.method === "POST" ? row({ reason: "manual" }) : listing([row()]) }, { status: init?.method === "POST" ? 202 : 200 })
    })
    const api = clientSiteRebuildsApi(CLIENT)
    expect((await api.list()).rebuilds).toHaveLength(1)
    expect((await api.rebuildNow()).reason).toBe("manual")
    expect(calls).toEqual([
      { method: "GET", url: "http://localhost:8000/studio/proxy/admin/site-rebuilds?limit=10" },
      { method: "POST", url: "http://localhost:8000/studio/proxy/admin/site-rebuilds" },
    ])
  })

  it("throws with the status for a refusal", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "forbidden", message: "needs deploy" }, { status: 403, statusText: "Forbidden" }))
    await expect(clientSiteRebuildsApi(CLIENT).rebuildNow()).rejects.toThrow("403")
  })
})
