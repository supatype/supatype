/**
 * `<McpConsent />`: the one approval screen. It signs the person in first when no one is, then shows
 * who is asking, what they would be able to do and where the browser goes, and answers Approve or Deny
 * through `auth.oauth`.
 */

import React from "react"
import { describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer"
import { SupatypeError, type OAuthApi, type OAuthAuthorization, type OAuthAuthorizationLookup } from "@supatype/client"
import { McpConsent, describeScopes, redirectHost, type McpConsentAuth } from "../src/McpConsent.js"

const CALLBACK = "http://127.0.0.1:33333/callback?code=abc&state=s"

function authorization(over: Partial<OAuthAuthorization> = {}): OAuthAuthorization {
  return {
    id: "auth-1",
    redirectUri: "http://127.0.0.1:33333/callback",
    scope: "mcp:read mcp:write",
    scopes: ["mcp:read", "mcp:write"],
    resource: "https://app.example/mcp/v1",
    client: { id: "c1", name: "Claude", uri: "https://claude.ai", logoUri: "", verified: true },
    user: { id: "u1", email: "ada@example.com" },
    ...over,
  }
}

type Answered = Awaited<ReturnType<OAuthApi["approve"]>>
type Looked = Awaited<ReturnType<OAuthApi["getAuthorization"]>>

function api(lookup: Looked, answer: Answered = { data: { redirectUrl: CALLBACK }, error: null }): OAuthApi {
  return {
    getAuthorization: vi.fn(() => Promise.resolve(lookup)),
    approve: vi.fn(() => Promise.resolve(answer)),
    deny: vi.fn(() => Promise.resolve(answer)),
    listGrants: vi.fn(),
    revokeGrant: vi.fn(),
  }
}

function found(over: Partial<OAuthAuthorization> = {}): Looked {
  const data: OAuthAuthorizationLookup = { kind: "request", authorization: authorization(over) }
  return { data, error: null }
}

const SIGNED_IN: McpConsentAuth = { state: "signed-in", signIn: <p>sign in here</p> }

async function show(oauth: OAuthApi, auth: McpConsentAuth = SIGNED_IN, navigate = vi.fn()): Promise<{ view: ReactTestRenderer; navigate: typeof navigate }> {
  let view!: ReactTestRenderer
  await act(async () => {
    view = create(
      <McpConsent request={{ oauth, authorizationId: "auth-1", serverName: "Acme Tasks" }} auth={auth} options={{ navigate }} />,
    )
  })
  return { view, navigate }
}

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === "string") return node
  return node.children.map(textOf).join("")
}

function shown(view: ReactTestRenderer): string {
  return textOf(view.root)
}

function isCallback(value: unknown): value is () => void {
  return typeof value === "function"
}

function press(view: ReactTestRenderer, label: string): Promise<void> {
  const button = view.root.findAllByType("button").find((b) => textOf(b) === label)
  if (button === undefined) throw new Error(`no ${label} button in: ${shown(view)}`)
  const onClick: unknown = button.props.onClick
  if (!isCallback(onClick)) throw new Error(`the ${label} button has no click handler`)
  return act(async () => {
    onClick()
  })
}

describe("signing in first", () => {
  it("shows the app's sign-in while signed out and asks the auth server nothing", async () => {
    const oauth = api(found())
    const { view } = await show(oauth, { state: "signed-out", signIn: <p>sign in here</p> })
    expect(shown(view)).toBe("sign in here")
    expect(oauth.getAuthorization).not.toHaveBeenCalled()
  })

  it("waits while the session is still loading", async () => {
    const oauth = api(found())
    const { view } = await show(oauth, { state: "loading", signIn: null })
    expect(shown(view)).toBe("Checking sign-in...")
    expect(oauth.getAuthorization).not.toHaveBeenCalled()
  })
})

describe("the request", () => {
  it("names the client, the server and the user, the scopes in words, and the redirect host and address", async () => {
    const { view } = await show(api(found()))
    const text = shown(view)
    expect(text).toContain("Claude wants to access Acme Tasks as ada@example.com")
    expect(text).toContain("Read and change your data")
    expect(text).toContain("After you answer, your browser goes to 127.0.0.1:33333")
    expect(text).toContain("http://127.0.0.1:33333/callback")
    expect(text).toContain("Approve only a connection you started yourself")
    expect(text).not.toContain("Unverified")
  })

  it("shows the redirect host in bold, apart from the address", async () => {
    const { view } = await show(api(found()))
    const strong = view.root.findByType("strong")
    expect(textOf(strong)).toBe("127.0.0.1:33333")
  })

  it("warns that an app that registered itself is unverified", async () => {
    const { view } = await show(api(found({ client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: false } })))
    expect(shown(view)).toContain("Unverified")
    expect(shown(view)).toContain("registered itself")
  })

  it("identifies a metadata document client by the host of its client_id, prominently, with no Unverified badge", async () => {
    const client = { id: "https://app.example.com/oauth/client.json", name: "Example Agent", uri: "", logoUri: "", verified: false, registrationType: "metadata_document" } as const
    const { view } = await show(api(found({ client })))
    expect(shown(view)).toContain("Identified by app.example.com")
    expect(shown(view)).not.toContain("Unverified")
    expect(shown(view)).not.toContain("registered itself")
    expect(view.root.findAllByType("strong").map(textOf)).toContain("app.example.com")
  })

  it("keeps the Unverified badge for a dynamic client and shows no identifying host", async () => {
    const client = { id: "c1", name: "Claude", uri: "", logoUri: "", verified: false, registrationType: "dynamic" } as const
    const { view } = await show(api(found({ client })))
    expect(shown(view)).toContain("Unverified")
    expect(shown(view)).not.toContain("Identified by")
  })

  it("says read when only reading is asked, and shows a scope it does not know as it is", async () => {
    const { view } = await show(api(found({ scopes: ["mcp:read", "openid"] })))
    const text = shown(view)
    expect(text).toContain("Read your data")
    expect(text).not.toContain("change your data")
    expect(text).toContain("openid")
  })

  it("goes straight on when the request was already approved", async () => {
    const { view, navigate } = await show(api({ data: { kind: "redirect", url: CALLBACK }, error: null }))
    expect(navigate).toHaveBeenCalledWith(CALLBACK)
    expect(shown(view)).toBe("Sending you back to the app...")
  })
})

describe("answering", () => {
  it("approve asks the auth server and sends the browser where it says", async () => {
    const oauth = api(found())
    const { view, navigate } = await show(oauth)
    await press(view, "Approve")
    expect(oauth.approve).toHaveBeenCalledWith("auth-1")
    expect(oauth.deny).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(CALLBACK)
  })

  it("deny asks the auth server and sends the browser where it says", async () => {
    const denied = "http://127.0.0.1:33333/callback?error=access_denied"
    const oauth = api(found(), { data: { redirectUrl: denied }, error: null })
    const { view, navigate } = await show(oauth)
    await press(view, "Deny")
    expect(oauth.deny).toHaveBeenCalledWith("auth-1")
    expect(oauth.approve).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(denied)
  })

  it("shows why an answer was refused, and does not navigate", async () => {
    const oauth = api(found(), { data: null, error: new SupatypeError({ message: "bad", status: 400 }) })
    const { view, navigate } = await show(oauth)
    await press(view, "Approve")
    expect(shown(view)).toContain("already been answered")
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe("an address the screen will not open", () => {
  const address = "javascript:void(0)//?code=abc"

  it.each(["Approve", "Deny"])("shows an error, and stays, when %s is answered with it", async (label) => {
    const { view, navigate } = await show(api(found(), { data: { redirectUrl: address }, error: null }))
    await press(view, label)
    expect(shown(view)).toContain("This page will not open the address")
    expect(navigate).not.toHaveBeenCalled()
  })

  it("shows an error, and stays, when an approved request names it", async () => {
    const { view, navigate } = await show(api({ data: { kind: "redirect", url: address }, error: null }))
    expect(shown(view)).toContain("This page will not open the address")
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe("refusals", () => {
  async function refusedWith(error: SupatypeError, auth: McpConsentAuth = SIGNED_IN): Promise<string> {
    const { view, navigate } = await show(api({ data: null, error }), auth)
    expect(navigate).not.toHaveBeenCalled()
    return shown(view)
  }

  it("explains an expired, unknown or foreign request (404)", async () => {
    expect(await refusedWith(new SupatypeError({ message: "x", status: 404 }))).toContain("expired, never existed, or was started by a different account")
  })

  it("explains a sign-in that does not fit the request (401)", async () => {
    expect(await refusedWith(new SupatypeError({ message: "x", status: 401 }))).toContain("Sign in again")
  })

  it("says so when the server cannot be reached", async () => {
    expect(await refusedWith(new SupatypeError({ message: "network down" }))).toContain("Could not reach the auth server")
  })

  it("says so when the server's answer cannot be read", async () => {
    expect(await refusedWith(new SupatypeError({ message: "x", code: "unreadable_response" }))).toContain("could not read")
  })

  it("offers Sign out only when the host gave one", async () => {
    const error = new SupatypeError({ message: "x", status: 401 })
    const without = await show(api({ data: null, error }))
    expect(without.view.root.findAllByType("button").map(textOf)).toEqual(["Try again"])
    const onSignOut = vi.fn(() => Promise.resolve())
    const withOut = await show(api({ data: null, error }), { ...SIGNED_IN, onSignOut })
    await press(withOut.view, "Sign out")
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it("asks again on Try again", async () => {
    const oauth = api({ data: null, error: new SupatypeError({ message: "x", status: 500 }) })
    const { view } = await show(oauth)
    await press(view, "Try again")
    expect(oauth.getAuthorization).toHaveBeenCalledTimes(2)
  })
})

describe("helpers", () => {
  it("words the scopes, with changing implying reading", () => {
    expect(describeScopes(["mcp:read"])).toEqual(["Read your data"])
    expect(describeScopes(["mcp:write"])).toEqual(["Read and change your data"])
    expect(describeScopes(["mcp:read", "mcp:write"])).toEqual(["Read and change your data"])
    expect(describeScopes([])).toEqual([])
  })

  it("reads the host from a redirect address, or gives the text back when it is not one", () => {
    expect(redirectHost("https://claude.ai/api/mcp/auth_callback")).toBe("claude.ai")
    expect(redirectHost("not a url")).toBe("not a url")
  })
})
