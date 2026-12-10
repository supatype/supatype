import { describe, expectTypeOf, it } from "vitest"
import type { HasMany, HasOne, ManyToMany, Model, RelatedTo, RelatedToOptions, UUID } from "../src/index.js"

/**
 * `columns` names the link columns of a relation to a model with a composite primary key. Only
 * `RelatedTo` holds the link, so only it takes the option. These declarations are the test, and
 * `tests/tsconfig.json` typechecks them: a regression is a compile error here.
 */
type Membership = Model<{ org: UUID; seat: string }>

type Assignment = Model<{
  id: UUID
  membership: RelatedTo<Membership, { columns: ["org", "membership_seat"]; required: true }>
  reader: RelatedTo<Membership, { columns: readonly ["a", "b"] }>
  one: RelatedTo<Membership, { columns: ["only_one"] }>
}>

describe("relation columns option", () => {
  it("is part of the RelatedTo options", () => {
    expectTypeOf<RelatedToOptions["columns"]>().toEqualTypeOf<readonly [string, ...string[]] | undefined>()
    expectTypeOf<Assignment>().toHaveProperty("membership")
  })

  it("is an error on a relation that does not hold the link", () => {
    // @ts-expect-error HasMany does not take columns
    type Bad1 = HasMany<Membership, { columns: ["a", "b"] }>
    // @ts-expect-error HasOne does not take columns
    type Bad2 = HasOne<Membership, { columns: ["a", "b"] }>
    // @ts-expect-error ManyToMany does not take columns
    type Bad3 = ManyToMany<Membership, { columns: ["a", "b"] }>
    // @ts-expect-error an empty list names no column
    type Bad4 = RelatedTo<Membership, { columns: [] }>
    expectTypeOf<[Bad1, Bad2, Bad3, Bad4]>().not.toBeAny()
  })
})
