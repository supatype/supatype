import { describe, expect, it } from "vitest"
import { decodeJwtPayload } from "../src/jwt.js"

/** A payload segment as a token carries it: UTF-8 JSON, base64url without padding. */
function segment(claims: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(claims))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

describe("decodeJwtPayload", () => {
  it("reads a claim holding characters outside ASCII as the text it was signed with", () => {
    const claims = { sub: "u1", user_metadata: { name: "José Müller 李" } }
    expect(decodeJwtPayload(segment(claims))).toEqual(claims)
  })

  it("answers null for a segment that is not base64url JSON", () => {
    expect(decodeJwtPayload("not json")).toBeNull()
  })
})
