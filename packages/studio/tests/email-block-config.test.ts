import { EMAIL_BLOCKS } from "@supatype/shared/email"
import { describe, expect, it } from "vitest"
import { WIDGET_TYPES, type BlockTypeConfig } from "../src/config.js"

// The email blocks are handed to the block editor as they are, so their fields must be Studio's.
const configs: readonly BlockTypeConfig[] = EMAIL_BLOCKS

describe("email blocks as Studio block types", () => {
  it("names only widgets Studio draws", () => {
    const widgets: readonly string[] = WIDGET_TYPES
    const used = configs.flatMap((block) => block.fields.map((field) => field.widget))
    expect(used.filter((widget) => !widgets.includes(widget))).toEqual([])
    expect(configs.map((block) => block.name)).toEqual(["heading", "text", "picture", "button", "columns", "divider", "logo"])
  })
})
