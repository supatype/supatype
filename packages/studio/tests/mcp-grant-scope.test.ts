import { describe, expect, it } from "vitest"
import { formatGrantScope, grantAccessScope, isConsentChoiceValid, parseGrantScope } from "../src/lib/mcp-grant-scope.js"

const A = "11111111-1111-4111-8111-111111111111"
const B = "22222222-2222-4222-8222-222222222222"

describe("parseGrantScope", () => {
  it("reads read-only access and the organisations", () => {
    expect(parseGrantScope(`mcp:read org:${A} org:${B}`)).toEqual({ readOnly: true, orgIds: [A, B] })
  })

  it("is not read-only when mcp:write is granted", () => {
    expect(parseGrantScope(`mcp:read mcp:write org:${A}`)).toEqual({ readOnly: false, orgIds: [A] })
  })

  it("treats mcp:write alone as read and write", () => {
    expect(parseGrantScope("mcp:write").readOnly).toBe(false)
  })

  it("has no organisations when none are named", () => {
    expect(parseGrantScope("mcp:read")).toEqual({ readOnly: true, orgIds: [] })
    expect(parseGrantScope("")).toEqual({ readOnly: true, orgIds: [] })
  })

  it("ignores unknown scopes and an empty org entry", () => {
    expect(parseGrantScope(`openid email org: mcp:read org:${A} extra`)).toEqual({ readOnly: true, orgIds: [A] })
  })

  it("drops duplicate organisations and keeps the first order", () => {
    expect(parseGrantScope(`org:${B} org:${A} org:${B}  mcp:read   org:${A}`).orgIds).toEqual([B, A])
  })
})

describe("formatGrantScope", () => {
  it("writes read-only as mcp:read plus the organisations", () => {
    expect(formatGrantScope({ readOnly: true, orgIds: [A] })).toBe(`mcp:read org:${A}`)
  })

  it("adds mcp:write when not read-only", () => {
    expect(formatGrantScope({ readOnly: false, orgIds: [A, B] })).toBe(`mcp:read mcp:write org:${A} org:${B}`)
  })

  it("drops duplicates and blank ids", () => {
    expect(formatGrantScope({ readOnly: true, orgIds: [A, A, ""] })).toBe(`mcp:read org:${A}`)
  })

  it("round trips through parse", () => {
    const grant = { readOnly: false, orgIds: [B, A] }
    expect(parseGrantScope(formatGrantScope(grant))).toEqual(grant)
  })
})

describe("isConsentChoiceValid", () => {
  it("needs at least one organisation", () => {
    expect(isConsentChoiceValid({ readOnly: true, orgIds: [] })).toBe(false)
    expect(isConsentChoiceValid({ readOnly: false, orgIds: [A] })).toBe(true)
  })
})

describe("grantAccessScope", () => {
  it("is the one scope that says what the grant may do", () => {
    expect(grantAccessScope({ readOnly: true, orgIds: [A] })).toBe("mcp:read")
    expect(grantAccessScope({ readOnly: false, orgIds: [A] })).toBe("mcp:write")
  })
})
