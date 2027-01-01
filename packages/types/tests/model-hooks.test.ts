import { describe, expectTypeOf, it } from "vitest"
import type { ModelMeta } from "../src/index.js"

type Hooks = NonNullable<ModelMeta<{ id: string }>["hooks"]>

describe("ModelMeta.hooks", () => {
  it("lets an after-hook ask for every column", () => {
    expectTypeOf<{ function: "notify"; columns: "all" }>().toExtend<NonNullable<Hooks["afterChange"]>>()
    expectTypeOf<{ function: "purge"; columns: "all" }>().toExtend<NonNullable<Hooks["afterDelete"]>>()
    expectTypeOf<{ function: "notify"; columns: "safe" }>().toExtend<NonNullable<Hooks["afterChange"]>>()
  })

  it("keeps columns off the before-hooks, which see the request rather than the stored row", () => {
    expectTypeOf<{ function: "moderate"; columns: "all" }>().not.toExtend<NonNullable<Hooks["beforeChange"]>>()
    expectTypeOf<{ function: "guard"; columns: "all" }>().not.toExtend<NonNullable<Hooks["beforeDelete"]>>()
  })

  it("lets an after-hook set its rows per call, and no other hook", () => {
    expectTypeOf<{ function: "notify"; rowsPerCall: 250 }>().toExtend<NonNullable<Hooks["afterChange"]>>()
    expectTypeOf<{ function: "purge"; rowsPerCall: 1 }>().toExtend<NonNullable<Hooks["afterDelete"]>>()
    expectTypeOf<{ function: "moderate"; rowsPerCall: 250 }>().not.toExtend<NonNullable<Hooks["beforeChange"]>>()
  })

  it("lets an after-hook opt out of waiting for large saves, and no other hook", () => {
    expectTypeOf<{ function: "index"; waitForLargeSaves: false }>().toExtend<NonNullable<Hooks["afterChange"]>>()
    expectTypeOf<{ function: "purge"; waitForLargeSaves: true }>().toExtend<NonNullable<Hooks["afterDelete"]>>()
    expectTypeOf<{ function: "moderate"; waitForLargeSaves: false }>().not.toExtend<NonNullable<Hooks["beforeChange"]>>()
    expectTypeOf<{ function: "guard"; waitForLargeSaves: false }>().not.toExtend<NonNullable<Hooks["beforeDelete"]>>()
    expectTypeOf<{ function: "index"; waitForLargeSaves: "no" }>().not.toExtend<NonNullable<Hooks["afterChange"]>>()
  })

  it("accepts no other value for columns", () => {
    expectTypeOf<{ function: "notify"; columns: "every" }>().not.toExtend<NonNullable<Hooks["afterChange"]>>()
  })
})
