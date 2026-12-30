import { vi } from "vitest"
import { SupatypeError } from "../../src/errors.js"
import type { OAuthApi, OAuthAuthorization, OAuthAuthorizationLookup } from "../../src/auth-oauth.js"

/**
 * An OAuth API and a request to answer, for every suite of the MCP consent screen. Not named
 * `*.test.ts`, so vitest does not collect it as a suite.
 */

export const CALLBACK = "http://127.0.0.1:33333/callback?code=abc&state=s"

/** Addresses no consent screen may send the browser to. */
export const REFUSED_ADDRESSES = [
  "javascript:void(0)//?code=abc",
  " JavaScript:void(0)",
  "java\tscript:void(0)",
  "data:text/html,hello",
  "blob:https://app.example/1",
  "vbscript:msgbox",
  "file:///etc/hosts",
  "about:blank",
  "http://app.example/callback",
  "/callback",
  "",
]

/** Addresses a client may be answered at. */
export const ALLOWED_ADDRESSES = [
  CALLBACK,
  "http://localhost:33333/callback",
  "http://[::1]:33333/callback",
  "https://app.example/callback?code=abc",
  "cursor://anysphere.cursor-mcp/oauth/callback?code=abc",
  "com.example.app://callback",
]

export function authorization(over: Partial<OAuthAuthorization> = {}): OAuthAuthorization {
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

export type Answered = Awaited<ReturnType<OAuthApi["approve"]>>
export type Looked = Awaited<ReturnType<OAuthApi["getAuthorization"]>>

export function api(lookup: Looked, answer: Answered = { data: { redirectUrl: CALLBACK }, error: null }): OAuthApi {
  return {
    getAuthorization: vi.fn(() => Promise.resolve(lookup)),
    approve: vi.fn(() => Promise.resolve(answer)),
    deny: vi.fn(() => Promise.resolve(answer)),
    listGrants: vi.fn(),
    revokeGrant: vi.fn(),
  }
}

export function found(over: Partial<OAuthAuthorization> = {}): Looked {
  const data: OAuthAuthorizationLookup = { kind: "request", authorization: authorization(over) }
  return { data, error: null }
}

export function refused(status?: number, code?: string): Looked {
  return { data: null, error: new SupatypeError({ message: "refused", ...(status !== undefined && { status }), ...(code !== undefined && { code }) }) }
}
