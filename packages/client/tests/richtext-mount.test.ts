import { describe, expect, it } from "vitest"
import { RICHTEXT_ATTRIBUTES, RICHTEXT_EVENTS } from "../src/bindings.js"

describe("richtext mount contract", () => {
  it("names the attributes both sides agree on", () => {
    expect(RICHTEXT_ATTRIBUTES).toEqual({
      mount: "data-supatype-richtext",
      slot: "data-supatype-slot",
      editing: "data-supatype-editing",
    })
  })

  it("names the events both sides agree on", () => {
    expect(RICHTEXT_EVENTS).toEqual({
      claim: "supatype:richtext-claim",
      ready: "supatype:richtext-ready",
      release: "supatype:richtext-release",
      slot: "supatype:richtext-slot",
      slotGone: "supatype:richtext-slot-gone",
    })
  })
})
