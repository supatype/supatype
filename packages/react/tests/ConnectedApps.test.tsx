/**
 * `<ConnectedApps />`: the signed-in user's approved apps and MCP API keys, with revoke on both and
 * create on keys. A new key's secret is shown once, with a copy button and a plain warning.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer"
import {
  SupatypeError,
  type CreatedMcpKey,
  type McpKey,
  type McpKeysApi,
  type OAuthApi,
  type OAuthGrant,
} from "@supatype/client"
import { ConnectedApps, type ConnectedAppsApi } from "../src/ConnectedApps.js"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ok = <T,>(data: T): Promise<{ data: T; error: null }> => Promise.resolve({ data, error: null })
const refusedWith = (status?: number): Promise<{ data: null; error: SupatypeError }> =>
  Promise.resolve({ data: null, error: new SupatypeError({ message: "refused", ...(status !== undefined && { status }) }) })

const GRANT: OAuthGrant = {
  client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: true },
  scopes: ["mcp:read", "mcp:write"],
  grantedAt: "2026-11-29T10:00:00Z",
}
const KEY: McpKey = { id: "k1", name: "nightly export", scopes: ["mcp:read"], createdAt: "2026-11-20T09:00:00Z", lastUsedAt: null }
const CREATED: CreatedMcpKey = { id: "k2", key: "stmcp_SECRETSECRETSECRET", name: "script", scopes: ["mcp:read"], createdAt: "2026-11-30T09:00:00Z" }

function apis(over: { grants?: OAuthGrant[]; keys?: McpKey[] } = {}): { oauth: OAuthApi; mcpKeys: McpKeysApi } {
  const grants = [...(over.grants ?? [GRANT])]
  const keys = [...(over.keys ?? [KEY])]
  return {
    oauth: {
      getAuthorization: vi.fn(),
      approve: vi.fn(),
      deny: vi.fn(),
      listGrants: vi.fn(() => ok(grants)),
      revokeGrant: vi.fn(() => ok(null)),
    },
    mcpKeys: {
      list: vi.fn(() => ok(keys)),
      create: vi.fn(() => ok(CREATED)),
      revoke: vi.fn(() => ok(null)),
    },
  }
}

async function show(api: ConnectedAppsApi): Promise<ReactTestRenderer> {
  let view!: ReactTestRenderer
  await act(async () => {
    view = create(<ConnectedApps api={api} />)
  })
  return view
}

function textOf(node: ReactTestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("")
}
const shown = (view: ReactTestRenderer): string => textOf(view.root)

function isCallback(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === "function"
}

function rowOf(view: ReactTestRenderer, words: string): ReactTestInstance {
  const row = view.root.findAllByType("tr").find((r) => textOf(r).includes(words))
  if (row === undefined) throw new Error(`no row with ${words} in: ${shown(view)}`)
  return row
}

async function pressIn(scope: ReactTestInstance, label: string): Promise<void> {
  const button = scope.findAllByType("button").find((b) => textOf(b) === label)
  if (button === undefined) throw new Error(`no ${label} button`)
  const onClick: unknown = button.props.onClick
  if (!isCallback(onClick)) throw new Error(`${label} has no click handler`)
  await act(async () => {
    onClick()
  })
}

async function typeName(view: ReactTestRenderer, value: string): Promise<void> {
  const input = view.root.findByType("input")
  const onChange: unknown = input.props.onChange
  if (!isCallback(onChange)) throw new Error("input has no change handler")
  await act(async () => {
    onChange({ target: { value } })
  })
}

describe("connected apps", () => {
  it("lists each approved app with its access and the date it was approved", async () => {
    const view = await show(apis())
    const row = textOf(rowOf(view, "Claude"))
    expect(row).toContain("Read and change your data")
    expect(row).toContain("2026-11-29")
  })

  it("names a metadata document app by its host when it sends no name", async () => {
    const grant: OAuthGrant = {
      ...GRANT,
      client: { id: "https://agent.example.org/client.json", name: "", uri: "", logoUri: "", verified: false, registrationType: "metadata_document" },
    }
    const view = await show(apis({ grants: [grant] }))
    expect(shown(view)).toContain("agent.example.org")
  })

  it("says so when there are none", async () => {
    const view = await show(apis({ grants: [], keys: [] }))
    expect(shown(view)).toContain("No apps are connected to your account.")
    expect(shown(view)).toContain("You have no API keys.")
  })

  it("revokes an app by its client id and drops it from the list", async () => {
    const api = apis()
    const view = await show(api)
    await pressIn(rowOf(view, "Claude"), "Revoke")
    expect(api.oauth.revokeGrant).toHaveBeenCalledWith("c1")
    expect(shown(view)).not.toContain("Claude")
    expect(shown(view)).toContain("No apps are connected to your account.")
  })

  it("keeps the app and says so when the revoke is refused", async () => {
    const api = apis()
    vi.mocked(api.oauth.revokeGrant).mockReturnValueOnce(refusedWith(500))
    const view = await show(api)
    await pressIn(rowOf(view, "Claude"), "Revoke")
    expect(shown(view)).toContain("Could not revoke that app. Try again.")
    expect(rowOf(view, "Claude")).toBeDefined()
  })

  it("shows why the list could not load, and Try again asks again", async () => {
    const api = apis()
    vi.mocked(api.oauth.listGrants).mockReturnValueOnce(refusedWith(401))
    const view = await show(api)
    expect(shown(view)).toContain("Your sign-in is not valid. Sign in again to continue.")
    await pressIn(view.root, "Try again")
    expect(api.oauth.listGrants).toHaveBeenCalledTimes(2)
    expect(shown(view)).toContain("Claude")
  })

  it("holds a list that threw as a failure and reports it once", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const api = apis()
    vi.mocked(api.oauth.listGrants).mockRejectedValueOnce(new Error("boom"))
    const view = await show(api)
    expect(shown(view)).toContain("Could not load your connected apps.")
    expect(log).toHaveBeenCalledOnce()
  })

  it("says it is loading until the lists land", async () => {
    const api = apis()
    vi.mocked(api.oauth.listGrants).mockReturnValueOnce(new Promise(() => undefined))
    const view = await show(api)
    expect(shown(view)).toContain("Loading connected apps...")
  })
})

describe("api keys", () => {
  it("lists each key with its access, when it was made and that it was never used", async () => {
    const view = await show(apis())
    const row = textOf(rowOf(view, "nightly export"))
    expect(row).toContain("Read your data")
    expect(row).toContain("2026-11-20")
    expect(row).toContain("Never")
  })

  it("shows when a key was last used", async () => {
    const view = await show(apis({ keys: [{ ...KEY, lastUsedAt: "2026-11-28T08:00:00Z" }] }))
    expect(textOf(rowOf(view, "nightly export"))).toContain("2026-11-28")
  })

  it("revokes a key and drops it from the list", async () => {
    const api = apis()
    const view = await show(api)
    await pressIn(rowOf(view, "nightly export"), "Revoke")
    expect(api.mcpKeys.revoke).toHaveBeenCalledWith("k1")
    expect(shown(view)).not.toContain("nightly export")
  })

  it("keeps the key and says so when the revoke is refused", async () => {
    const api = apis()
    vi.mocked(api.mcpKeys.revoke).mockReturnValueOnce(refusedWith(500))
    const view = await show(api)
    await pressIn(rowOf(view, "nightly export"), "Revoke")
    expect(shown(view)).toContain("Could not revoke that key. Try again.")
  })

  it("will not create a key without a name", async () => {
    const api = apis()
    const view = await show(api)
    await pressIn(view.root, "Create key")
    expect(api.mcpKeys.create).not.toHaveBeenCalled()
    expect(shown(view)).toContain("Give the key a name.")
  })

  it("creates a key with read access by default and shows the secret once, with a warning", async () => {
    const api = apis()
    const view = await show(api)
    await typeName(view, "script")
    await pressIn(view.root, "Create key")
    expect(api.mcpKeys.create).toHaveBeenCalledWith({ name: "script", scopes: ["mcp:read"] })
    expect(shown(view)).toContain("stmcp_SECRETSECRETSECRET")
    expect(shown(view)).toContain("You will not see this key again.")

    await pressIn(view.root, "I have copied it")
    expect(shown(view)).not.toContain("stmcp_SECRETSECRETSECRET")
    expect(shown(view)).toContain("script")
  })

  it("creates a key that can change data when that access is chosen", async () => {
    const api = apis()
    const view = await show(api)
    await typeName(view, "writer")
    const onChange: unknown = view.root.findByType("select").props.onChange
    if (!isCallback(onChange)) throw new Error("select has no change handler")
    await act(async () => {
      onChange({ target: { value: "1" } })
    })
    await pressIn(view.root, "Create key")
    expect(api.mcpKeys.create).toHaveBeenCalledWith({ name: "writer", scopes: ["mcp:read", "mcp:write"] })
  })

  it("copies the secret to the clipboard and says it did", async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    const view = await show(apis())
    await typeName(view, "script")
    await pressIn(view.root, "Create key")
    await pressIn(view.root, "Copy")
    expect(writeText).toHaveBeenCalledWith("stmcp_SECRETSECRETSECRET")
    expect(shown(view)).toContain("Copied")
  })

  it("says so, and keeps the secret on screen, when the clipboard is unavailable", async () => {
    vi.stubGlobal("navigator", {})
    const view = await show(apis())
    await typeName(view, "script")
    await pressIn(view.root, "Create key")
    await pressIn(view.root, "Copy")
    expect(shown(view)).toContain("Could not copy. Select the key and copy it yourself.")
    expect(shown(view)).toContain("stmcp_SECRETSECRETSECRET")
  })

  it("shows why a key could not be created", async () => {
    const api = apis()
    vi.mocked(api.mcpKeys.create).mockReturnValueOnce(refusedWith(500))
    const view = await show(api)
    await typeName(view, "script")
    await pressIn(view.root, "Create key")
    expect(shown(view)).toContain("Could not create the key. Try again.")
    expect(shown(view)).not.toContain("stmcp_")
  })

  it("loads and fails each list on its own", async () => {
    const api = apis()
    vi.mocked(api.mcpKeys.list).mockReturnValueOnce(refusedWith(500))
    const view = await show(api)
    expect(shown(view)).toContain("Could not load your API keys.")
    expect(shown(view)).toContain("Claude")
  })
})
