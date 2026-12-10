// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SharePreview } from "../src/components/SharePreview.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { previewRecordBody, previewRecordQuery } from "../src/hooks/usePreviewLinks.js"
import { normalizeAdminConfig } from "../src/lib/normalize-admin-config.js"
import { button, testClient } from "./support.js"

/**
 * A preview link covers one record. For a model keyed on several fields it names the record by an
 * object of every key field (`recordKey`), never by Studio's own JSON-array id, and the server is
 * sent exactly one of the two. The engine's `recordColumns` is read from the admin config.
 */

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
const KEY = { org: "acme", seat: "3" }

interface Call {
  url: string
  method: string
  body: unknown
}

let root: Root | null = null
let container: HTMLElement
let calls: Call[] = []

async function render(element: React.ReactElement): Promise<void> {
  calls = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/studio/auth/verify")) return Response.json({ sub: "u1", role: "admin", permissions: {} })
    calls.push({ url: decodeURIComponent(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return Response.json(init?.method === "POST" ? { code: "abc", id: "l1", expiresAt: "2026-12-10T00:00:00Z" } : { links: [] })
  })
  container = document.createElement("div")
  root = createRoot(container)
  await act(async () => root!.render(<AdminClientContext.Provider value={CLIENT}>{element}</AdminClientContext.Provider>))
  for (let i = 0; i < 3; i++) await act(async () => {})
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = null
  vi.unstubAllGlobals()
})

describe("sharing a preview of a composite-keyed record", () => {
  const share = (recordKey: Record<string, string> | undefined) => (
    <SharePreview modelName="Membership" modelTable="memberships" recordId={JSON.stringify(["acme", "3"])} recordKey={recordKey} previewUrl="https://app.example/preview" />
  )

  it("lists the record's links by recordKey, and mints with recordKey and no recordId", async () => {
    await render(share(KEY))
    const listed = calls[0]
    expect(listed?.method).toBe("GET")
    expect(listed?.url).toContain(`/preview-links?model=memberships&recordKey=${JSON.stringify(KEY)}`)
    expect(listed?.url).not.toContain("recordId")

    await act(async () => button(container, "Share a preview").click())
    for (let i = 0; i < 3; i++) await act(async () => {})
    const minted = calls.find((c) => c.method === "POST")
    expect(minted?.body).toEqual({ scope: "record", model: "memberships", recordKey: KEY, ttl: 900 })
  })

  it("still lists and mints by recordId for a one-field key", async () => {
    await render(share(undefined))
    expect(calls[0]?.url).toContain("/preview-links?model=memberships&recordId=")
    await act(async () => button(container, "Share a preview").click())
    for (let i = 0; i < 3; i++) await act(async () => {})
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      scope: "record",
      model: "memberships",
      recordId: JSON.stringify(["acme", "3"]),
      ttl: 900,
    })
  })
})

describe("how a preview link names its record", () => {
  it("sends exactly one of recordId and recordKey", () => {
    expect(previewRecordBody({ recordId: "p1" })).toEqual({ recordId: "p1" })
    expect(previewRecordBody({ recordKey: KEY })).toEqual({ recordKey: KEY })
    expect(previewRecordQuery({ recordId: "a b" })).toBe("recordId=a%20b")
    expect(decodeURIComponent(previewRecordQuery({ recordKey: KEY }))).toBe(`recordKey=${JSON.stringify(KEY)}`)
  })
})

describe("reading recordColumns from the admin config", () => {
  const versionsOf = (versions: Record<string, unknown>) =>
    normalizeAdminConfig({ models: [{ name: "Membership", tableName: "memberships", fields: [], versions }] }).models[0]?.versions

  it("keeps the engine's list for a composite model", () => {
    const base = { versionsTable: "memberships_versions", keep: 20, drafts: true, localizedColumns: [] }
    expect(versionsOf({ ...base, recordColumns: ["record_org", "record_seat"] })?.recordColumns).toEqual(["record_org", "record_seat"])
  })

  it("leaves it out for a one-field model and for an engine that sends none", () => {
    const base = { versionsTable: "posts_versions", keep: 20, drafts: true, localizedColumns: [] }
    expect(versionsOf(base)).not.toHaveProperty("recordColumns")
    expect(versionsOf({ ...base, recordColumns: [] })).not.toHaveProperty("recordColumns")
  })
})
