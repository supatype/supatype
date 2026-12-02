import { afterEach, describe, expect, it, vi } from "vitest"
import { SupatypeError } from "../../src/errors.js"
import type { CreatedMcpKey, McpKey, McpKeysApi, OAuthApi, OAuthGrant } from "../../src/auth-oauth.js"

/**
 * What every framework's `ConnectedApps` owes the person at the screen, as rendered in a DOM.
 *
 * Shared by the Vue, Svelte and Solid suites, because the screens must show the same thing and
 * answer the same way; a copy per binding would let one drift. Not named `*.test.ts`, so vitest does
 * not collect it as a suite. The suite using it runs in a DOM environment.
 */

export interface ConnectedAppsMountProps {
  api: { oauth: OAuthApi; mcpKeys: McpKeysApi }
}

export interface ConnectedAppsMounted {
  container: HTMLElement
  unmount(): void
}

/** Draw the screen against `props.api`. */
export type MountConnectedApps = (props: ConnectedAppsMountProps) => ConnectedAppsMounted

const ROOT = ".supatype-connected-apps"
const part = (name: string): string => `${ROOT}__${name}`

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

const ok = <T>(data: T): Promise<{ data: T; error: null }> => Promise.resolve({ data, error: null })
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

export function describeConnectedAppsBinding(name: string, mount: MountConnectedApps): void {
  const open: ConnectedAppsMounted[] = []
  afterEach(() => {
    for (const mounted of open.splice(0)) mounted.unmount()
    document.body.innerHTML = ""
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function show(api = apis()) {
    const mounted = mount({ api })
    open.push(mounted)
    await settle()
    return { mounted, api, text: () => mounted.container.textContent ?? "" }
  }

  function find(mounted: ConnectedAppsMounted, selector: string): HTMLElement {
    const match = mounted.container.querySelector<HTMLElement>(selector)
    if (match === null) throw new Error(`nothing matches ${selector} in: ${mounted.container.innerHTML}`)
    return match
  }

  function rowOf(mounted: ConnectedAppsMounted, words: string): HTMLElement {
    const row = Array.from(mounted.container.querySelectorAll<HTMLElement>("tr")).find((r) => (r.textContent ?? "").includes(words))
    if (row === undefined) throw new Error(`no row with ${words} in: ${mounted.container.innerHTML}`)
    return row
  }

  async function click(scope: HTMLElement, selector: string): Promise<void> {
    const button = scope.querySelector<HTMLElement>(selector)
    if (button === null) throw new Error(`nothing matches ${selector} in: ${scope.innerHTML}`)
    button.click()
    await settle()
  }

  async function typeName(mounted: ConnectedAppsMounted, value: string): Promise<void> {
    const input = find(mounted, `input${part("name")}`)
    if (!(input instanceof HTMLInputElement)) throw new Error("the name field is not an input")
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
  }

  async function makeKey(mounted: ConnectedAppsMounted, keyName: string): Promise<void> {
    await typeName(mounted, keyName)
    await click(mounted.container, `button${part("create")}`)
  }

  describe(`${name} ConnectedApps`, () => {
    it("lists each approved app with its access and the date it was approved", async () => {
      const { mounted } = await show()
      const row = rowOf(mounted, "Claude").textContent ?? ""
      expect(row).toContain("Read and change your data")
      expect(row).toContain("2026-11-29")
    })

    it("names a metadata document app by its host when it sends no name", async () => {
      const grant: OAuthGrant = {
        ...GRANT,
        client: { id: "https://agent.example.org/client.json", name: "", uri: "", logoUri: "", verified: false, registrationType: "metadata_document" },
      }
      const { text } = await show(apis({ grants: [grant] }))
      expect(text()).toContain("agent.example.org")
    })

    it("says so when there are none", async () => {
      const { text } = await show(apis({ grants: [], keys: [] }))
      expect(text()).toContain("No apps are connected to your account.")
      expect(text()).toContain("You have no API keys.")
    })

    it("revokes an app by its client id and drops it from the list", async () => {
      const { mounted, api, text } = await show()
      await click(rowOf(mounted, "Claude"), `button${part("revoke")}`)
      expect(api.oauth.revokeGrant).toHaveBeenCalledWith("c1")
      expect(text()).not.toContain("Claude")
      expect(text()).toContain("No apps are connected to your account.")
    })

    it("keeps the app and says so when the revoke is refused", async () => {
      const api = apis()
      vi.mocked(api.oauth.revokeGrant).mockReturnValueOnce(refusedWith(500))
      const { mounted, text } = await show(api)
      await click(rowOf(mounted, "Claude"), `button${part("revoke")}`)
      expect(text()).toContain("Could not revoke that app. Try again.")
      expect(rowOf(mounted, "Claude")).toBeDefined()
    })

    it("shows why the list could not load, and Try again asks again", async () => {
      const api = apis()
      vi.mocked(api.oauth.listGrants).mockReturnValueOnce(refusedWith(401))
      const { mounted, text } = await show(api)
      expect(text()).toContain("Your sign-in is not valid. Sign in again to continue.")
      await click(find(mounted, `${part("apps")}`), `button${part("retry")}`)
      expect(api.oauth.listGrants).toHaveBeenCalledTimes(2)
      expect(text()).toContain("Claude")
    })

    it("holds a list that threw as a failure and reports it once", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
      const api = apis()
      vi.mocked(api.oauth.listGrants).mockRejectedValueOnce(new Error("boom"))
      const { text } = await show(api)
      expect(text()).toContain("Could not load your connected apps.")
      expect(log).toHaveBeenCalledOnce()
    })

    it("says it is loading until the lists land", async () => {
      const api = apis()
      vi.mocked(api.oauth.listGrants).mockReturnValueOnce(new Promise(() => undefined))
      const { text } = await show(api)
      expect(text()).toContain("Loading connected apps...")
    })

    it("lists each key with its access, when it was made and that it was never used", async () => {
      const { mounted } = await show()
      const row = rowOf(mounted, "nightly export").textContent ?? ""
      expect(row).toContain("Read your data")
      expect(row).toContain("2026-11-20")
      expect(row).toContain("Never")
    })

    it("shows when a key was last used", async () => {
      const { mounted } = await show(apis({ keys: [{ ...KEY, lastUsedAt: "2026-11-28T08:00:00Z" }] }))
      expect(rowOf(mounted, "nightly export").textContent).toContain("2026-11-28")
    })

    it("revokes a key and drops it from the list", async () => {
      const { mounted, api, text } = await show()
      await click(rowOf(mounted, "nightly export"), `button${part("revoke")}`)
      expect(api.mcpKeys.revoke).toHaveBeenCalledWith("k1")
      expect(text()).not.toContain("nightly export")
    })

    it("keeps the key and says so when the revoke is refused", async () => {
      const api = apis()
      vi.mocked(api.mcpKeys.revoke).mockReturnValueOnce(refusedWith(500))
      const { mounted, text } = await show(api)
      await click(rowOf(mounted, "nightly export"), `button${part("revoke")}`)
      expect(text()).toContain("Could not revoke that key. Try again.")
    })

    it("will not create a key without a name", async () => {
      const { mounted, api, text } = await show()
      await click(mounted.container, `button${part("create")}`)
      expect(api.mcpKeys.create).not.toHaveBeenCalled()
      expect(text()).toContain("Give the key a name.")
    })

    it("creates a key with read access by default and shows the secret once, with a warning", async () => {
      const { mounted, api, text } = await show()
      await makeKey(mounted, "script")
      expect(api.mcpKeys.create).toHaveBeenCalledWith({ name: "script", scopes: ["mcp:read"] })
      expect(text()).toContain("stmcp_SECRETSECRETSECRET")
      expect(text()).toContain("You will not see this key again.")

      await click(mounted.container, `button${part("done")}`)
      expect(text()).not.toContain("stmcp_SECRETSECRETSECRET")
      expect(text()).toContain("script")
    })

    it("creates a key that can change data when that access is chosen", async () => {
      const { mounted, api } = await show()
      await typeName(mounted, "writer")
      const select = find(mounted, `select${part("access")}`)
      if (!(select instanceof HTMLSelectElement)) throw new Error("the access field is not a select")
      select.value = "1"
      select.dispatchEvent(new Event("change", { bubbles: true }))
      await settle()
      await click(mounted.container, `button${part("create")}`)
      expect(api.mcpKeys.create).toHaveBeenCalledWith({ name: "writer", scopes: ["mcp:read", "mcp:write"] })
    })

    it("copies the secret to the clipboard and says it did", async () => {
      const writeText = vi.fn(() => Promise.resolve())
      vi.stubGlobal("navigator", { clipboard: { writeText } })
      const { mounted, text } = await show()
      await makeKey(mounted, "script")
      await click(mounted.container, `button${part("copy")}`)
      expect(writeText).toHaveBeenCalledWith("stmcp_SECRETSECRETSECRET")
      expect(text()).toContain("Copied")
    })

    it("says so, and keeps the secret on screen, when the clipboard is unavailable", async () => {
      vi.stubGlobal("navigator", {})
      const { mounted, text } = await show()
      await makeKey(mounted, "script")
      await click(mounted.container, `button${part("copy")}`)
      expect(text()).toContain("Could not copy. Select the key and copy it yourself.")
      expect(text()).toContain("stmcp_SECRETSECRETSECRET")
    })

    it("shows why a key could not be created", async () => {
      const api = apis()
      vi.mocked(api.mcpKeys.create).mockReturnValueOnce(refusedWith(500))
      const { mounted, text } = await show(api)
      await makeKey(mounted, "script")
      expect(text()).toContain("Could not create the key. Try again.")
      expect(text()).not.toContain("stmcp_")
    })

    it("loads and fails each list on its own", async () => {
      const api = apis()
      vi.mocked(api.mcpKeys.list).mockReturnValueOnce(refusedWith(500))
      const { text } = await show(api)
      expect(text()).toContain("Could not load your API keys.")
      expect(text()).toContain("Claude")
    })

  })
}
