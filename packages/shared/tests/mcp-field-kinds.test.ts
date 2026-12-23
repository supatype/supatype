import { describe, expect, it } from "vitest"
import { isMcpField } from "../src/manifest-maps.js"

const field = { name: "body", type: "jsonb", readable: true, writable: true, required: false, enum: null, description: null }

describe("an app MCP field", () => {
  it("reads the same without a kind, as an older manifest writes it", () => {
    expect(isMcpField(field)).toBe(true)
  })

  it("carries the kind and the block names of a rich text or blocks field", () => {
    expect(isMcpField({ ...field, kind: "richText", blocks: ["hero", "quote"] })).toBe(true)
    expect(isMcpField({ ...field, kind: "blocks", blocks: ["hero"] })).toBe(true)
    expect(isMcpField({ ...field, kind: "richText" })).toBe(true)
  })

  it("refuses a kind it does not know and block names that are not strings", () => {
    expect(isMcpField({ ...field, kind: "markdown" })).toBe(false)
    expect(isMcpField({ ...field, kind: "blocks", blocks: [1] })).toBe(false)
  })
})
