import { afterEach, describe, expect, it, vi } from "vitest"
import { AuthClient } from "../src/auth.js"
import { SupatypeError } from "../src/errors.js"
import type { Session } from "../src/types.js"
import { fetchCall, fetchReturning, header, jsonBody, jsonResponse, mockFetch } from "./support/fetch-mock.js"
import { liveAccessToken } from "./support/jwt.js"

/**
 * `auth.oauth` (the consent API and the user's grants) and `auth.mcpKeys`: both call the auth server
 * as the signed-in user and hand back `{ data, error }` like the rest of `auth`.
 */

const AUTH_URL = "http://localhost:9999/auth/v1"
const HEADERS = { apikey: "anon", "Content-Type": "application/json" }
const CALLBACK = "http://127.0.0.1:33333/callback?code=abc&state=s"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const USER = { id: "u1", appMetadata: {}, userMetadata: {}, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }

function signedIn(): { client: AuthClient; token: string } {
  const token = liveAccessToken()
  const session: Session = { accessToken: token, tokenType: "bearer", expiresIn: 3600, refreshToken: "r", user: USER }
  const client = new AuthClient(AUTH_URL, HEADERS, { initialSession: session, persistSession: false, detectSessionInUrl: false })
  return { client, token }
}

const DETAILS = {
  authorization_id: "a b",
  redirect_uri: "http://127.0.0.1:33333/callback",
  scope: "mcp:read mcp:write",
  scopes: ["mcp:read", "mcp:write"],
  resource: "https://app.example/mcp/v1",
  client: { id: "c1", name: "Claude", uri: "https://claude.ai", logo_uri: "https://claude.ai/logo.png", verified: false },
  user: { id: "u1", email: "ada@example.com" },
}

describe("oauth.getAuthorization", () => {
  it("reads the request as the signed-in user, with the scopes, resource and verified flag", async () => {
    const { client, token } = signedIn()
    const fetch = fetchReturning(DETAILS)
    vi.stubGlobal("fetch", fetch)

    const { data, error } = await client.oauth.getAuthorization("a b")

    const call = fetchCall(fetch)
    expect(call.url).toBe(`${AUTH_URL}/oauth/authorizations/a%20b`)
    expect(header(call.init, "Authorization")).toBe(`Bearer ${token}`)
    expect(header(call.init, "apikey")).toBe("anon")
    expect(error).toBeNull()
    expect(data).toEqual({
      kind: "request",
      authorization: {
        id: "a b",
        redirectUri: "http://127.0.0.1:33333/callback",
        scope: "mcp:read mcp:write",
        scopes: ["mcp:read", "mcp:write"],
        resource: "https://app.example/mcp/v1",
        client: { id: "c1", name: "Claude", uri: "https://claude.ai", logoUri: "https://claude.ai/logo.png", verified: false },
        user: { id: "u1", email: "ada@example.com" },
      },
    })
  })

  it("splits the scope string when the server sends no list, and reads a missing verified flag as false", async () => {
    const { client } = signedIn()
    const { scopes: _scopes, resource: _resource, ...old } = DETAILS
    vi.stubGlobal("fetch", fetchReturning({ ...old, client: { id: "c1", name: "Claude" } }))

    const { data } = await client.oauth.getAuthorization("a")

    expect(data?.kind === "request" && data.authorization.scopes).toEqual(["mcp:read", "mcp:write"])
    expect(data?.kind === "request" && data.authorization.resource).toBeNull()
    expect(data?.kind === "request" && data.authorization.client.verified).toBe(false)
  })

  it.each([
    ["metadata_document", "metadata_document"],
    ["dynamic", "dynamic"],
    ["manual", "manual"],
    ["something_new", undefined],
  ])("reads registration_type %s as %s", async (sent, read) => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ ...DETAILS, client: { ...DETAILS.client, registration_type: sent } }))

    const { data } = await client.oauth.getAuthorization("a")

    expect(data?.kind === "request" && data.authorization.client.registrationType).toBe(read)
  })

  it("leaves registrationType absent when an older server sends no registration_type", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning(DETAILS))

    const { data } = await client.oauth.getAuthorization("a")

    expect(data?.kind === "request" && "registrationType" in data.authorization.client).toBe(false)
  })

  it("passes an already approved request on as a redirect", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ redirect_url: CALLBACK }))
    expect((await client.oauth.getAuthorization("a")).data).toEqual({ kind: "redirect", url: CALLBACK })
  })

  it("returns the server's refusal with its status", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ msg: "not found" }, 404))
    const { data, error } = await client.oauth.getAuthorization("a")
    expect(data).toBeNull()
    expect(error).toBeInstanceOf(SupatypeError)
    expect(error?.status).toBe(404)
  })

  it("returns an error, not a throw, when the server cannot be reached", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", mockFetch(() => Promise.reject(new TypeError("network down"))))
    const { error } = await client.oauth.getAuthorization("a")
    expect(error?.message).toBe("network down")
    expect(error?.status).toBeUndefined()
  })

  it("says so when the answer is not a request it can read", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ nothing: true }))
    expect((await client.oauth.getAuthorization("a")).error?.code).toBe("unreadable_response")
  })

  it("refuses without a session and sends nothing", async () => {
    const fetch = fetchReturning(DETAILS)
    vi.stubGlobal("fetch", fetch)
    const client = new AuthClient(AUTH_URL, HEADERS, { persistSession: false, detectSessionInUrl: false })
    const { error } = await client.oauth.getAuthorization("a")
    expect(error?.status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("oauth.approve and oauth.deny", () => {
  it("posts the action to the consent route and returns where the browser goes", async () => {
    const { client, token } = signedIn()
    const fetch = fetchReturning({ redirect_url: CALLBACK })
    vi.stubGlobal("fetch", fetch)

    expect(await client.oauth.approve("a b")).toEqual({ data: { redirectUrl: CALLBACK }, error: null })

    const call = fetchCall(fetch)
    expect(call.url).toBe(`${AUTH_URL}/oauth/authorizations/a%20b/consent`)
    expect(call.init.method).toBe("POST")
    expect(jsonBody(call.init)).toEqual({ action: "approve" })
    expect(header(call.init, "Authorization")).toBe(`Bearer ${token}`)
    expect(header(call.init, "Content-Type")).toBe("application/json")
  })

  it("posts deny", async () => {
    const { client } = signedIn()
    const fetch = fetchReturning({ redirect_url: "http://127.0.0.1:33333/callback?error=access_denied" })
    vi.stubGlobal("fetch", fetch)
    const { data } = await client.oauth.deny("a")
    expect(jsonBody(fetchCall(fetch).init)).toEqual({ action: "deny" })
    expect(data?.redirectUrl).toContain("access_denied")
  })

  it("returns the refusal of an answer", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ msg: "bad" }, 400))
    expect((await client.oauth.approve("a")).error?.status).toBe(400)
  })

  it("says so when the server does not say where to go next", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({}))
    expect((await client.oauth.approve("a")).error?.message).toContain("could not read")
  })
})

describe("oauth grants", () => {
  it("lists the apps the user has approved", async () => {
    const { client } = signedIn()
    const fetch = fetchReturning([{ client: { id: "c1", name: "Claude", verified: true }, scopes: ["mcp:read"], granted_at: "2026-11-29T10:00:00Z" }])
    vi.stubGlobal("fetch", fetch)

    const { data } = await client.oauth.listGrants()

    expect(fetchCall(fetch).url).toBe(`${AUTH_URL}/user/oauth/grants`)
    expect(data).toEqual([
      { client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: true }, scopes: ["mcp:read"], grantedAt: "2026-11-29T10:00:00Z" },
    ])
  })

  it("revokes a grant by client id", async () => {
    const { client } = signedIn()
    const fetch = mockFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal("fetch", fetch)

    expect(await client.oauth.revokeGrant("c 1")).toEqual({ data: null, error: null })

    const call = fetchCall(fetch)
    expect(call.url).toBe(`${AUTH_URL}/user/oauth/grants?client_id=c%201`)
    expect(call.init.method).toBe("DELETE")
  })
})

describe("mcpKeys", () => {
  it("lists the user's keys", async () => {
    const { client } = signedIn()
    const fetch = fetchReturning([{ id: "k1", name: "Laptop", scopes: ["mcp:read"], created_at: "2026-11-29T10:00:00Z", last_used_at: null }])
    vi.stubGlobal("fetch", fetch)

    const { data } = await client.mcpKeys.list()

    expect(fetchCall(fetch).url).toBe(`${AUTH_URL}/user/mcp-keys`)
    expect(data).toEqual([{ id: "k1", name: "Laptop", scopes: ["mcp:read"], createdAt: "2026-11-29T10:00:00Z", lastUsedAt: null }])
  })

  it("creates a key and returns its secret", async () => {
    const { client } = signedIn()
    const created = { id: "k1", key: `stmcp_${"a".repeat(40)}`, name: "Laptop", scopes: ["mcp:read", "mcp:write"], created_at: "2026-11-29T10:00:00Z" }
    const fetch = mockFetch(() => Promise.resolve(jsonResponse(created, 201)))
    vi.stubGlobal("fetch", fetch)

    const { data } = await client.mcpKeys.create({ name: "Laptop", scopes: ["mcp:read", "mcp:write"] })

    const call = fetchCall(fetch)
    expect(call.url).toBe(`${AUTH_URL}/user/mcp-keys`)
    expect(call.init.method).toBe("POST")
    expect(jsonBody(call.init)).toEqual({ name: "Laptop", scopes: ["mcp:read", "mcp:write"] })
    expect(data).toEqual({ id: "k1", key: created.key, name: "Laptop", scopes: ["mcp:read", "mcp:write"], createdAt: "2026-11-29T10:00:00Z" })
  })

  it("revokes a key by id", async () => {
    const { client } = signedIn()
    const fetch = mockFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal("fetch", fetch)

    expect(await client.mcpKeys.revoke("k1")).toEqual({ data: null, error: null })

    const call = fetchCall(fetch)
    expect(call.url).toBe(`${AUTH_URL}/user/mcp-keys/k1`)
    expect(call.init.method).toBe("DELETE")
  })

  it("returns a refused revoke as an error", async () => {
    const { client } = signedIn()
    vi.stubGlobal("fetch", fetchReturning({ msg: "not found" }, 404))
    expect((await client.mcpKeys.revoke("k1")).error?.status).toBe(404)
  })
})
