// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { OAuthConsentGate, PendingConsentRedirect } from "../src/components/OAuthConsentGate.js"
import { browserNavigation } from "../src/lib/browser-navigation.js"
import { authorizationIdFrom, consentLocation, isConsentPath, pendingAuthorization, rememberPending, scopesOf } from "../src/lib/oauth-consent.js"
import { act, button, isolateEachTest, mount, settle, testClient } from "./support.js"

/**
 * An MCP client's sign-in lands on this page with an authorization id. Whoever is signed in to the
 * project answers it for themselves, so the page asks for a sign-in, not for a Studio role.
 */

isolateEachTest()

const API = "http://localhost:18540"
const AUTHORIZATION = `${API}/auth/v1/oauth/authorizations/auth-1`
const CALLBACK = "http://127.0.0.1:33333/callback?code=abc&state=s"

const DETAILS = {
  authorization_id: "auth-1",
  redirect_uri: "http://127.0.0.1:33333/callback",
  scope: "openid email",
  client: { id: "c1", name: "Claude Code", uri: "https://claude.com" },
  user: { id: "u1", email: "ada@example.com" },
}

interface Seen {
  url: string
  method: string
  body?: unknown
  authorization: string | null
}

let seen: Seen[] = []

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

type Answer = () => Response

/** The auth server: `lookup` answers the GET, `consent` the POST, and anything else is refused. */
function serve(lookup: Answer, consent: Answer = () => json({ redirect_url: CALLBACK })): void {
  seen = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    const headers = new Headers(init?.headers)
    seen.push({ url, method: init?.method ?? "GET", ...(body !== undefined && { body }), authorization: headers.get("Authorization") })
    if (url === `${API}/auth/v1/settings`) return json({ external: { email: true } })
    if (url === AUTHORIZATION) return lookup()
    if (url === `${AUTHORIZATION}/consent`) return consent()
    return json({ error: "unexpected" }, 404)
  })
}

function gate(token: string | null, retry?: boolean): React.ReactElement {
  return <OAuthConsentGate endpoint={{ apiBaseUrl: API, anonKey: "anon-key" }} authClient={testClient({ url: API, token, ...(retry !== undefined && { retry }) })} authorizationId="auth-1" />
}

function text(view: { container: HTMLElement }): string {
  return view.container.textContent ?? ""
}

const assign = vi.spyOn(browserNavigation, "assign")

beforeEach(() => {
  sessionStorage.clear()
  assign.mockClear()
  assign.mockImplementation(() => {})
})

describe("signed out", () => {
  it("offers a sign-in, asks the server nothing, and remembers the request", async () => {
    serve(() => json(DETAILS))
    const view = await mount(gate(null))
    await settle()
    expect(text(view)).toContain("Sign in to approve this connection")
    expect(seen.some((s) => s.url === AUTHORIZATION)).toBe(false)
    expect(pendingAuthorization()).toBe("auth-1")
  })

  it("brings someone who came back from a provider to the request, id intact", async () => {
    rememberPending("auth-1")
    await mount(<PendingConsentRedirect authClient={testClient({ url: API, token: "tok" })} basename="/studio" />)
    await settle()
    expect(assign).toHaveBeenCalledWith("/studio/oauth/consent?authorization_id=auth-1")
    expect(pendingAuthorization()).toBeNull()
  })

  it("does not move someone who is still signed out", async () => {
    rememberPending("auth-1")
    await mount(<PendingConsentRedirect authClient={testClient({ url: API })} basename="/studio" />)
    await settle()
    expect(assign).not.toHaveBeenCalled()
  })
})

describe("signed in", () => {
  it("goes straight on when consent was already given", async () => {
    serve(() => json({ redirect_url: CALLBACK }))
    await mount(gate("tok"))
    await settle()
    expect(assign).toHaveBeenCalledWith(CALLBACK)
    expect(seen.find((s) => s.url === AUTHORIZATION)?.authorization).toBe("Bearer tok")
  })

  it("says who is asking, for what, and where it goes, with a warning", async () => {
    serve(() => json(DETAILS))
    const view = await mount(gate("tok"))
    await settle()
    const shown = text(view)
    expect(shown).toContain("Claude Code wants to access localhost:18540 as ada@example.com")
    expect(shown).toContain("openid")
    expect(shown).toContain("email")
    expect(shown).toContain("http://127.0.0.1:33333/callback")
    expect(shown).toContain("Approve only a connection you started yourself")
    expect(assign).not.toHaveBeenCalled()
  })

  it("approve posts the action and goes where the server says", async () => {
    serve(() => json(DETAILS))
    const view = await mount(gate("tok"))
    await settle()
    await act(() => button(view.container, "Approve").click())
    await settle()
    const post = seen.find((s) => s.method === "POST")
    expect(post?.body).toEqual({ action: "approve" })
    expect(post?.authorization).toBe("Bearer tok")
    expect(assign).toHaveBeenCalledWith(CALLBACK)
  })

  it("deny posts the action and goes where the server says", async () => {
    const denied = "http://127.0.0.1:33333/callback?error=access_denied"
    serve(() => json(DETAILS), () => json({ redirect_url: denied }))
    const view = await mount(gate("tok"))
    await settle()
    await act(() => button(view.container, "Deny").click())
    await settle()
    expect(seen.find((s) => s.method === "POST")?.body).toEqual({ action: "deny" })
    expect(assign).toHaveBeenCalledWith(denied)
  })
})

describe("refusals", () => {
  async function shownFor(lookup: Answer): Promise<string> {
    serve(lookup)
    const view = await mount(gate("tok"))
    await settle()
    expect(assign).not.toHaveBeenCalled()
    return text(view)
  }

  it("explains an expired, unknown or foreign request (404)", async () => {
    expect(await shownFor(() => json({ msg: "not found" }, 404))).toContain("expired, never existed, or was started by a different account")
  })

  it("explains a request that was already answered (400)", async () => {
    expect(await shownFor(() => json({ msg: "bad" }, 400))).toContain("already been answered")
  })

  it("says so when the server cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network down")
    })
    const view = await mount(gate("tok", false))
    await settle()
    expect(text(view)).toContain("Could not reach the auth server")
  })

  it("shows the refusal of an answer, and does not navigate", async () => {
    serve(() => json(DETAILS), () => json({ msg: "bad" }, 400))
    const view = await mount(gate("tok"))
    await settle()
    await act(() => button(view.container, "Approve").click())
    await settle()
    expect(text(view)).toContain("already been answered")
    expect(assign).not.toHaveBeenCalled()
  })
})

describe("addresses", () => {
  it("recognises the page under Studio's base, and reads the id", () => {
    expect(isConsentPath("/studio/oauth/consent", "/studio")).toBe(true)
    expect(isConsentPath("/oauth/consent/", undefined)).toBe(true)
    expect(isConsentPath("/studio/models", "/studio")).toBe(false)
    expect(authorizationIdFrom("?authorization_id=abc%20d")).toBe("abc d")
    expect(authorizationIdFrom("?authorization_id=")).toBeNull()
    expect(consentLocation("a b", "/studio/")).toBe("/studio/oauth/consent?authorization_id=a%20b")
    expect(scopesOf(" openid  email ")).toEqual(["openid", "email"])
  })
})
