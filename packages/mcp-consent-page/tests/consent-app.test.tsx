// @vitest-environment jsdom
import { createClient, type Session } from "@supatype/client"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi, type Mock } from "vitest"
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

const PAGE = { origin: API, pathname: "/auth/v1/oauth/consent", search: "?authorization_id=auth-1" }
const CONSENT_URL = `${API}/auth/v1/oauth/consent?authorization_id=auth-1`

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

type FetchCall = [url: string, init?: RequestInit | undefined]
type FetchMock = Mock<(url: string, init?: RequestInit) => Promise<Response>>

/** A fetch that answers the project's settings, and records every call. */
function projectFetch(settings: unknown): FetchMock {
  return vi.fn(async (url: string) => {
    if (url === `${API}/auth/v1/settings`) return json(settings)
    if (url.startsWith(`${API}/auth/v1/authorize`)) return json({ url: "https://github.com/login/oauth/authorize?x=1" })
    return json({}, 200)
  })
}

function callsTo(fetch: FetchMock, prefix: string): FetchCall[] {
  return fetch.mock.calls.filter(([url]) => url.startsWith(prefix))
}

function labelled(view: HTMLElement, selector: string, text: string): HTMLElement | undefined {
  return [...view.querySelectorAll<HTMLElement>(selector)].find((el) => (el.textContent ?? "").includes(text))
}

describe("ConsentApp", () => {
  it("says there is nothing to approve when the address names no request", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(null)} page={{ ...PAGE, search: "" }} appName="Acme Tasks" />)
    expect(view.textContent).toContain("No request to approve")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("asks the auth server about the request on the same origin and shows who is asking, for what, of which app and as whom", async () => {
    const fetch: FetchMock = vi.fn(async () => json(DETAILS))
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(SESSION)} page={PAGE} appName="Acme Tasks" />)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] ?? ["", {}]
    expect(url).toBe(`${API}/auth/v1/oauth/authorizations/auth-1`)
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok")
    const text = view.textContent ?? ""
    expect(text).toContain("Claude wants to access Acme Tasks as ada@example.com")
    expect(text).toContain("Read your data")
    expect(text).toContain("Unverified")
    expect(text).toContain("claude.ai")
  })
})

describe("ConsentApp with a metadata document client", () => {
  it("shows the host of the client_id as its identity and no Unverified badge", async () => {
    const client = { id: "https://agent.example.org/client.json", name: "Example Agent", verified: false, registration_type: "metadata_document" }
    vi.stubGlobal("fetch", vi.fn(async () => json({ ...DETAILS, client })))
    const view = await mount(<ConsentApp client={clientFor(SESSION)} page={PAGE} appName="Acme Tasks" />)
    const text = view.textContent ?? ""
    expect(text).toContain("Identified by agent.example.org")
    expect(text).not.toContain("Unverified")
  })
})

describe("ConsentApp signed out", () => {
  it("offers every method the project has on: password, a magic link and each provider", async () => {
    const fetch = projectFetch({ external: { email: true, github: true, google: true, phone: true, discord: false } })
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    expect(view.textContent).toContain("Sign in to approve this connection")
    expect(view.querySelector('input[type="password"]')).not.toBeNull()
    expect(labelled(view, "button", "Send magic link")).toBeDefined()
    expect(labelled(view, "button", "Sign in with GitHub")).toBeDefined()
    expect(labelled(view, "button", "Sign in with Google")).toBeDefined()
    expect(labelled(view, "button", "Discord")).toBeUndefined()
    expect(callsTo(fetch, `${API}/auth/v1/oauth`)).toHaveLength(0)
  })

  it("offers only the providers when email sign-in is off", async () => {
    vi.stubGlobal("fetch", projectFetch({ external: { email: false, github: true } }))
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    expect(view.querySelector('input[type="password"]')).toBeNull()
    expect(labelled(view, "button", "Send magic link")).toBeUndefined()
    expect(labelled(view, "button", "Sign in with GitHub")).toBeDefined()
  })

  it("says so when the project has no way to sign in on", async () => {
    vi.stubGlobal("fetch", projectFetch({ external: { email: false } }))
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    expect(view.textContent).toContain("No sign-in method is turned on")
  })

  it("falls back to the password form when the settings cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 500)))
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    expect(view.querySelector('input[type="password"]')).not.toBeNull()
  })

  it("sends a provider sign-in back to this page, carrying the authorization id", async () => {
    // The browser is sent to the provider by assigning `location.href`, which jsdom cannot follow.
    const location = { href: CONSENT_URL, origin: API, hash: "", search: PAGE.search, pathname: PAGE.pathname }
    vi.stubGlobal("location", location)
    vi.stubGlobal("fetch", projectFetch({ external: { email: true, github: true } }))
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    await act(async () => labelled(view, "button", "Sign in with GitHub")?.click())
    await vi.waitFor(() => expect(location.href).not.toBe(CONSENT_URL))
    const query = new URL(location.href).searchParams
    expect(new URL(location.href).pathname).toBe("/auth/v1/authorize")
    expect(query.get("provider")).toBe("github")
    expect(query.get("redirect_to")).toBe(CONSENT_URL)
  })

  it("sends a magic link back to this page, carrying the authorization id", async () => {
    const fetch = projectFetch({ external: { email: true } })
    vi.stubGlobal("fetch", fetch)
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    const email = view.querySelector<HTMLInputElement>("#st-magic-email")
    expect(email).not.toBeNull()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(email, "ada@example.com")
      email?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => email?.form?.requestSubmit())
    await vi.waitFor(() => expect(callsTo(fetch, `${API}/auth/v1/otp`)).toHaveLength(1))
    const [call] = callsTo(fetch, `${API}/auth/v1/otp`)
    expect(new URL(call?.[0] ?? "").searchParams.get("redirect_to")).toBe(CONSENT_URL)
  })

  it("styles every control with a class, because the page's policy refuses a style attribute", async () => {
    vi.stubGlobal("fetch", projectFetch({ external: { email: true, github: true } }))
    const view = await mount(<ConsentApp client={clientFor(null)} page={PAGE} appName="Acme Tasks" />)
    for (const button of view.querySelectorAll("button")) {
      expect(button.getAttribute("style"), button.textContent ?? "").toBeNull()
      expect(button.className).not.toBe("")
    }
  })
})
