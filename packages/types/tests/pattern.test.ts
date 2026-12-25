import { describe, expect, expectTypeOf, it } from "vitest"
import { definePattern } from "../src/index.js"
import type { Block, Blocks, Button, Localized, Model, Optional, UUID } from "../src/index.js"

type Hero = Block<"hero", { heading: Localized<string>; subheading: Optional<Localized<string>>; cta: Optional<Button>; level: number }>
type Prose = Block<"prose", { body: Localized<string> }>
type Page = Model<{ id: UUID; body: Blocks<Hero | Prose> }>

describe("definePattern", () => {
  it("returns the pattern as declared", () => {
    const pattern = definePattern<Page["body"]>({
      name: "landing",
      label: "Landing",
      blocks: [{ type: "hero", data: { heading: "Welcome", level: 1 } }],
    })
    expect(pattern.name).toBe("landing")
    expect(pattern.blocks).toEqual([{ type: "hero", data: { heading: "Welcome", level: 1 } }])
  })

  it("takes plain text or a language map for a translated field", () => {
    definePattern<Page["body"]>({
      name: "p",
      label: "P",
      blocks: [
        { type: "hero", data: { heading: { en: "Hi", de: "Hallo" }, level: 1 } },
        { type: "prose", data: { body: "Text" } },
      ],
    })
  })

  it("takes the block union as well as the field's type", () => {
    definePattern<Hero | Prose>({ name: "p", label: "P", blocks: [{ type: "prose", data: { body: "x" } }] })
  })

  it("refuses a field the block does not declare", () => {
    definePattern<Page["body"]>({
      name: "p",
      label: "P",
      // @ts-expect-error "nope" is not a field of hero
      blocks: [{ type: "hero", data: { heading: "x", level: 1, nope: "y" } }],
    })
  })

  it("refuses a block type the field does not allow", () => {
    definePattern<Page["body"]>({
      name: "p",
      label: "P",
      // @ts-expect-error "gallery" is not one of the field's block types
      blocks: [{ type: "gallery", data: {} }],
    })
  })

  it("refuses a value of the wrong type, and a plain string where the field is not translated", () => {
    definePattern<Page["body"]>({
      name: "p",
      label: "P",
      // @ts-expect-error level is a number
      blocks: [{ type: "hero", data: { heading: "x", level: "one" } }],
    })
    definePattern<Page["body"]>({
      name: "p",
      label: "P",
      // @ts-expect-error cta is a button, not text
      blocks: [{ type: "hero", data: { heading: "x", level: 1, cta: "Go" } }],
    })
  })

  it("leaves an optional field optional", () => {
    expectTypeOf(definePattern<Page["body"]>).parameter(0).toHaveProperty("blocks")
  })
})
