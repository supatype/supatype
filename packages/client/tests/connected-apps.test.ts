/**
 * What every `ConnectedApps` screen shares: naming a grant, showing a date, the access a key can be
 * given, and why a call failed.
 */

import { describe, expect, it } from "vitest"
import { SupatypeError } from "../src/errors.js"
import type { OAuthGrant } from "../src/auth-oauth.js"
import { KEY_ACCESS_CHOICES, connectedAppsFailure, grantTitle, shortDate } from "../src/connected-apps.js"

const grant = (client: Partial<OAuthGrant["client"]>): OAuthGrant => ({
  client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: true, ...client },
  scopes: ["mcp:read"],
  grantedAt: "2026-11-29T10:00:00Z",
})

describe("grantTitle", () => {
  it("is the client's name", () => {
    expect(grantTitle(grant({}))).toBe("Claude")
  })

  it("is the host of a metadata document client's id when it has no name", () => {
    expect(grantTitle(grant({ id: "https://agent.example.org/client.json", name: "", registrationType: "metadata_document" }))).toBe("agent.example.org")
  })

  it("is a plain noun when nothing else names it", () => {
    expect(grantTitle(grant({ name: "" }))).toBe("An application")
  })
})

describe("shortDate", () => {
  it("shows a timestamp as a calendar date", () => {
    expect(shortDate("2026-11-29T23:59:00Z")).toBe("2026-11-29")
  })

  it("gives back text that is not a date, and an empty string as empty", () => {
    expect(shortDate("last week")).toBe("last week")
    expect(shortDate("")).toBe("")
  })
})

describe("KEY_ACCESS_CHOICES", () => {
  it("offers reading, then changing with reading implied", () => {
    expect(KEY_ACCESS_CHOICES).toEqual([
      { label: "Read your data", scopes: ["mcp:read"] },
      { label: "Read and change your data", scopes: ["mcp:read", "mcp:write"] },
    ])
  })
})

describe("connectedAppsFailure", () => {
  const error = (status?: number, code?: string): SupatypeError =>
    new SupatypeError({ message: "x", ...(status !== undefined && { status }), ...(code !== undefined && { code }) })

  it.each([
    [401, undefined, "Sign in again"],
    [403, undefined, "Sign in again"],
    [200, "unreadable_response", "could not read"],
    [undefined, undefined, "Could not reach the auth server"],
    [500, undefined, "the fallback"],
  ])("explains status %s code %s", (status, code, words) => {
    expect(connectedAppsFailure(error(status, code), "the fallback")).toContain(words)
  })
})
