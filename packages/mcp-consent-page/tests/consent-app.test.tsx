// @vitest-environment jsdom
import { createClient, type Session } from "@supatype/client"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { authorizationIdFrom, ConsentApp } from "../src/ConsentApp.js"

/**
 * The default approval page: the request comes from the address, a signed-out visitor gets the
 * app's own sign-in, and a signed-in one gets `McpConsent` for the request.
 */

// React reads this to know the test is acting.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const API = "https://app.example"
const USER = { id: "u1", appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" }
const SESSION: Session = {
  accessToken: "tok",
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  refreshToken: "",
  user: USER,
}
const DETAILS = {
  authorization_id: "auth-1",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  scope: "mcp:read",
  scopes: ["mcp:read"],
  client: { id: "c1", name: "Claude", verified: false },
  user: { id: "u1", email: "ada@example.com" },
}

const roots: Root[] = []
const containers: HTMLElement[] = []

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  for (const el of containers.splice(0)) el.remove()
  vi.unstubAllGlobals()
})

function clientFor(session: Session | null): ReturnType<typeof createClient> {
  return createClient({
    url: API,
    anonKey: "anon",
    ...(session !== null && { initialSession: session }),
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
  })
}

async function mount(element: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div")
  document.body.append(container)
  containers.push(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => root.render(element))
  await act(async () => {})
  return container
}

describe("the address", () => {
  it("reads the authorization id, or null when there is none", () => {
    expect(authorizationIdFrom("?authorization_id=abc%20d")).toBe("abc d")
    expect(authorizationIdFrom("?authorization_id=")).toBeNull()
    expect(authorizationIdFrom("")).toBeNull()
  })
})

describe("ConsentApp", () => {
  it("says there is nothing to approve when the address names no request", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(null)} search="" host="app.example" />)
    expect(view.textContent).toContain("No request to approve")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("offers the app's sign-in to a visitor who is signed out, and asks the auth server nothing", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(null)} search="?authorization_id=auth-1" host="app.example" />)
    expect(view.textContent).toContain("Sign in to approve this connection")
    expect(view.querySelector('input[type="password"]')).not.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("asks about the request on the same origin and shows who is asking, for what and as whom", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(DETAILS), { status: 200, headers: { "Content-Type": "application/json" } }))
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(SESSION)} search="?authorization_id=auth-1" host="app.example" />)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = (fetch.mock.calls as unknown as [string, RequestInit][])[0] ?? ["", {}]
    expect(url).toBe(`${API}/auth/v1/oauth/authorizations/auth-1`)
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok")
    const text = view.textContent ?? ""
    expect(text).toContain("Claude wants to access app.example as ada@example.com")
    expect(text).toContain("Read your data")
    expect(text).toContain("Unverified")
    expect(text).toContain("claude.ai")
  })
})
