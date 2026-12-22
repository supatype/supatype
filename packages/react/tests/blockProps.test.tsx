import { describe, expect, it } from "vitest"
import { blockProps, blocksProps } from "../src/index.js"

describe("blocksProps and blockProps", () => {
  it("marks a container with its field", () => {
    expect(blocksProps("sections")).toEqual({ "data-supatype-blocks": "sections" })
  })

  it("marks a block with its index and field, as strings for the DOM", () => {
    expect(blockProps("sections", 2)).toEqual({ "data-supatype-block": "2", "data-supatype-block-of": "sections" })
  })

  it("adds the label only when given one, so no empty attribute is rendered", () => {
    expect(blockProps("sections", 0, "hero")).toEqual({
      "data-supatype-block": "0",
      "data-supatype-block-of": "sections",
      "data-supatype-block-type": "hero",
    })
    expect("data-supatype-block-type" in blockProps("sections", 0)).toBe(false)
  })
})
