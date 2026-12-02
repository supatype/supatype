/**
 * The state behind every framework's `ConnectedApps`: what a slow reload, a disposed screen and a
 * made key do. The rendered behaviour is tested per framework through `describeConnectedAppsBinding`.
 */

import { describe, expect, it, vi } from "vitest"
import { SupatypeError } from "../src/errors.js"
import type { McpKey, McpKeysApi, OAuthApi, OAuthGrant } from "../src/auth-oauth.js"
import { createConnectedAppsController, type ConnectedAppsApi } from "../src/connected-apps.js"

type Answer<T> = { data: T; error: null } | { data: null; error: SupatypeError }

const GRANT: OAuthGrant = { client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: true }, scopes: ["mcp:read"], grantedAt: "2026-11-29T10:00:00Z" }
const KEY: McpKey = { id: "k1", name: "nightly", scopes: ["mcp:read"], createdAt: "2026-11-20T09:00:00Z", lastUsedAt: null }

const ok = <T>(data: T): Promise<Answer<T>> => Promise.resolve({ data, error: null })

function api(listGrants: OAuthApi["listGrants"]): ConnectedAppsApi {
  const oauth: OAuthApi = { getAuthorization: vi.fn(), approve: vi.fn(), deny: vi.fn(), listGrants, revokeGrant: vi.fn(() => ok(null)) }
  const mcpKeys: McpKeysApi = {
    list: vi.fn(() => ok([KEY])),
    create: vi.fn(() => ok({ id: "k2", key: "stmcp_SECRET", name: "script", scopes: ["mcp:read"], createdAt: "2026-11-30T09:00:00Z" })),
    revoke: vi.fn(() => ok(null)),
  }
  return { oauth, mcpKeys }
}

const later = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe("createConnectedAppsController", () => {
  it("ignores a load that was overtaken by a reload", async () => {
    let answerFirst: (answer: Answer<OAuthGrant[]>) => void = () => undefined
    const listGrants = vi
      .fn<OAuthApi["listGrants"]>()
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockReturnValueOnce(ok([GRANT]))
    const controller = createConnectedAppsController(api(listGrants))
    controller.load()
    controller.reload("grants")
    await later()
    answerFirst({ data: [], error: null })
    await later()
    expect(controller.view().grants).toEqual({ kind: "ready", items: [GRANT] })
  })

  it("tells nobody once disposed", async () => {
    const controller = createConnectedAppsController(api(vi.fn(() => ok([GRANT]))))
    const listener = vi.fn()
    controller.subscribe(listener)
    controller.load()
    controller.dispose()
    listener.mockClear()
    await later()
    expect(listener).not.toHaveBeenCalled()
  })

  it("puts a made key at the top of the list without its secret, and keeps the secret until dismissed", async () => {
    const controller = createConnectedAppsController(api(vi.fn(() => ok([GRANT]))))
    controller.load()
    await later()
    expect(await controller.createKey("  script  ", 0)).toBe(true)
    const { keys, created } = controller.view()
    expect(created?.key).toBe("stmcp_SECRET")
    expect(keys.kind === "ready" && keys.items.map((k) => k.id)).toEqual(["k2", "k1"])
    expect(JSON.stringify(keys)).not.toContain("stmcp_SECRET")
    controller.dismissCreated()
    expect(controller.view().created).toBeNull()
  })

  it("marks a revoke in flight while its call is out", async () => {
    let finish: (answer: Answer<null>) => void = () => undefined
    const calls = api(vi.fn(() => ok([GRANT])))
    vi.mocked(calls.oauth.revokeGrant).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const controller = createConnectedAppsController(calls)
    controller.load()
    await later()
    const done = controller.revokeGrant("c1")
    expect(controller.view().revokingGrants).toEqual(["c1"])
    finish({ data: null, error: null })
    await done
    expect(controller.view().revokingGrants).toEqual([])
  })
})
