/**
 * Type tests for `increment` and `decrement`: what `deltas` accepts is read off the row's types.
 *
 * Checked by `tsc -p tests/tsconfig.json` (the `typecheck` script), not by `vitest run`: a
 * `@ts-expect-error` that stops being an error fails the build, and so does an `expectTypeOf`.
 */
import { describe, expectTypeOf, it } from "vitest"
import { createClient, type IncrementDeltas, type MutationBuilder } from "../src/index.js"

type ScoreRow = {
  id: string
  points: number
  best: number | null
  total: bigint
  streak: bigint | null
  name: string
  active: boolean
  notes: string | null
  payload: { a: number }
}

type ScoreTable = {
  Row: ScoreRow
  Insert: Partial<ScoreRow>
  Update: Partial<ScoreRow>
}

type Database = {
  public: { Tables: { scores: ScoreTable } }
}

const client = createClient<Database>({ url: "http://localhost:18473", anonKey: "anon-key" })

describe("IncrementDeltas", () => {
  it("takes a number or bigint for each number column, null allowed in the column", () => {
    expectTypeOf<IncrementDeltas<ScoreRow>["points"]>().toEqualTypeOf<number | bigint | undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["best"]>().toEqualTypeOf<number | bigint | undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["total"]>().toEqualTypeOf<number | bigint | undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["streak"]>().toEqualTypeOf<number | bigint | undefined>()
  })

  it("gives a column that is not a number no amount", () => {
    expectTypeOf<IncrementDeltas<ScoreRow>["name"]>().toEqualTypeOf<undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["active"]>().toEqualTypeOf<undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["notes"]>().toEqualTypeOf<undefined>()
    expectTypeOf<IncrementDeltas<ScoreRow>["payload"]>().toEqualTypeOf<undefined>()
  })

  it("accepts any column on a row that names none, as an untyped client has", () => {
    expectTypeOf<{ anything: number }>().toMatchTypeOf<IncrementDeltas<Record<string, unknown>>>()
  })
})

describe("increment and decrement on a typed client", () => {
  it("accept the number columns, one or several", () => {
    expectTypeOf(client.from("scores").increment({ points: 5 })).toMatchTypeOf<MutationBuilder<ScoreRow>>()
    expectTypeOf(client.from("scores").decrement({ points: 1, best: 2, total: 3n, streak: 4 })).toMatchTypeOf<MutationBuilder<ScoreRow>>()
  })

  it("refuse a column that is not a number, naming it a type error", () => {
    // @ts-expect-error a string column
    client.from("scores").increment({ name: 1 })
    // @ts-expect-error a boolean column
    client.from("scores").decrement({ active: 1 })
    // @ts-expect-error an object column
    client.from("scores").increment({ payload: 1 })
  })

  it("refuse a column the row does not have, and an amount that is not a number", () => {
    // @ts-expect-error no such column
    client.from("scores").increment({ missing: 1 })
    // @ts-expect-error a string amount
    client.from("scores").increment({ points: "5" })
  })
})
