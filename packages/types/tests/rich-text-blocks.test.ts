import { describe, expectTypeOf, it } from "vitest"
import type { SerializedBlockEditorState, SerializedEditorState, SerializedSupatypeBlockNode } from "../src/lexical.js"
import type { Block, Default, Localized, LocalizedModel, Model, Optional, RichText, UUID } from "../src/index.js"

type Hero = Block<"hero", { heading: string }>
type Quote = Block<"quote", { text: string; by: Optional<string> }>
type HeroEntry = { type: "hero"; data: { heading: string } }

type Document<T> = Exclude<T, string>
type Child<T> = T extends { root: { children: Array<infer C> } } ? C : never

describe("RichText<T>", () => {
  it("keeps a string literal argument as a default, as before", () => {
    expectTypeOf<"plain text">().toExtend<RichText<"Hello">>()
    expectTypeOf<SerializedEditorState>().toExtend<RichText<"Hello">>()
    expectTypeOf<RichText<"Hello">>().toExtend<SerializedEditorState | string>()
  })

  it("takes a Block<> as the allowed blocks, and a union of them", () => {
    expectTypeOf<RichText<Hero>>().not.toBeNever()
    expectTypeOf<RichText<Hero | Quote>>().not.toBeNever()
  })

  it("stores a document whose root may hold a block node of the union", () => {
    expectTypeOf<SerializedSupatypeBlockNode<HeroEntry>>().toExtend<Child<SerializedBlockEditorState<HeroEntry>>>()
    const doc: SerializedBlockEditorState<HeroEntry> = {
      root: {
        type: "root",
        version: 1,
        children: [{ type: "supatype-block", version: 1, block: { type: "hero", data: { heading: "Hi" } } }],
      },
    }
    expectTypeOf(doc).toExtend<RichText<Hero>>()
  })

  it("carries the union on the stored document, so a plain one is not enough", () => {
    expectTypeOf<Document<RichText<Hero>>>().toExtend<SerializedBlockEditorState<HeroEntry>>()
    expectTypeOf<SerializedEditorState>().not.toExtend<Document<RichText<Hero>>>()
  })

  it("is still a rich text field for every place that asks", () => {
    expectTypeOf<RichText<Hero | Quote>>().toExtend<RichText>()
  })

  it("refuses an argument that is neither a string nor a Block", () => {
    // @ts-expect-error a number is not a default and not a block
    type Bad = RichText<3>
    expectTypeOf<Bad>().not.toBeAny()
  })
})

describe("Localized rich text with blocks", () => {
  it("localises the field, one document per language", () => {
    type L = Localized<RichText<Hero>>
    expectTypeOf<L["__inner"]>().toEqualTypeOf<Record<string, RichText<Hero>>>()
  })

  it("keeps the blocks, and a default, when a LocalizedModel localises the field itself", () => {
    type Page = LocalizedModel<{ id: UUID; body: RichText<Hero>; intro: RichText<"hi"> }>
    expectTypeOf<Record<string, Document<RichText<Hero>>>>().toExtend<Page["body"]>()
    expectTypeOf<Record<string, Document<RichText<"hi">>>>().toExtend<Page["intro"]>()
  })

  it("composes with Default and Optional", () => {
    type Page = Model<{ id: UUID; body: Optional<Default<RichText<Hero>, "text">> }>
    expectTypeOf<Page>().not.toBeNever()
  })
})
