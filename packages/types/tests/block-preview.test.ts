import { describe, expectTypeOf, it } from "vitest"
import type { Block, BlockMeta, BlockPreview } from "../src/index.js"

type HeroFields = { heading: string; subheading: string; image: string }
type FieldName = "heading" | "subheading" | "image"

describe("Block preview", () => {
  it("names the block's own fields, and no others", () => {
    expectTypeOf<BlockPreview<HeroFields>>().toEqualTypeOf<{
      title?: FieldName
      subtitle?: FieldName
      media?: FieldName
    }>()
  })

  it("accepts a hint that names declared fields", () => {
    expectTypeOf<{ label: "Hero"; icon: "star"; preview: { title: "heading"; media: "image" } }>().toExtend<BlockMeta<HeroFields>>()
    type Hero = Block<"hero", HeroFields, { preview: { title: "heading"; media: "image" } }>
    expectTypeOf<Hero["type"]>().toEqualTypeOf<"hero">()
  })

  it("refuses a hint naming a field the block does not declare", () => {
    expectTypeOf<{ preview: { title: "nope" } }>().not.toExtend<BlockMeta<HeroFields>>()
    // @ts-expect-error "nope" is not a field of HeroFields
    type Bad = Block<"hero", HeroFields, { preview: { title: "nope" } }>
    expectTypeOf<Bad>().not.toBeNever()
  })

  it("does not claim the configuration is stored on an entry", () => {
    type Hero = Block<"hero", HeroFields, { label: "Hero"; preview: { title: "heading" } }>
    expectTypeOf<Hero["meta"]>().toEqualTypeOf<Record<string, unknown> | undefined>()
  })
})
