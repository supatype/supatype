import { describe, expect, it } from "vitest"
import { rebuildIdFrom } from "../src/site-rebuild-id.js"

// A rebuild's id travels CI -> `supatype deploy` -> the deployment, so a value that is not the UUID
// the request carried stops the deploy before a build runs.

const ID = "0f9c2c1e-6a1b-4f43-9d1e-2b6f3c1d8a77"

describe("rebuildIdFrom", () => {
  it("returns a UUID, lower-cased and trimmed", () => {
    expect(rebuildIdFrom({ SUPATYPE_REBUILD_ID: ID })).toBe(ID)
    expect(rebuildIdFrom({ SUPATYPE_REBUILD_ID: `  ${ID.toUpperCase()}\n` })).toBe(ID)
  })

  it("is undefined when unset or empty, as a workflow run by hand passes it", () => {
    expect(rebuildIdFrom({})).toBeUndefined()
    expect(rebuildIdFrom({ SUPATYPE_REBUILD_ID: "" })).toBeUndefined()
    expect(rebuildIdFrom({ SUPATYPE_REBUILD_ID: "   " })).toBeUndefined()
  })

  it("refuses a value that is not a UUID", () => {
    expect(() => rebuildIdFrom({ SUPATYPE_REBUILD_ID: "not-a-uuid" })).toThrow('SUPATYPE_REBUILD_ID must be the rebuildId the rebuild request carried (a UUID), got "not-a-uuid"')
    expect(() => rebuildIdFrom({ SUPATYPE_REBUILD_ID: `${ID}0` })).toThrow("a UUID")
    expect(() => rebuildIdFrom({ SUPATYPE_REBUILD_ID: "${{ github.event.client_payload.rebuildId }}" })).toThrow("a UUID")
  })
})
