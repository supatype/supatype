import { describe, expect, it } from "vitest"
import { blockProps, blocksProps, fieldProps } from "../src/index.js"

describe("blocksProps and blockProps", () => {
  it("marks a container with its field", () => {
    expect(blocksProps("sections")).toEqual({ "data-supatype-blocks": "sections" })
  })

  it("marks a block with its index and field, as strings for the DOM", () => {
    expect(blockProps("sections", 2)).toEqual({ "data-supatype-block": "2", "data-supatype-block-of": "sections" })
  })

  it("marks a nested block with the nested field's name, not its parent's", () => {
    expect(blockProps("right", 1)).toEqual({ "data-supatype-block": "1", "data-supatype-block-of": "right" })
    expect(blocksProps("right")).toEqual({ "data-supatype-blocks": "right" })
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

describe("fieldProps", () => {
  it("marks a plain text field with its name", () => {
    expect(fieldProps("heading")).toEqual({ "data-supatype-field": "heading" })
  })
})
