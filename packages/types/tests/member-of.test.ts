import { describe, expectTypeOf, it } from "vitest"
import type { MemberOf, Model, ModelMeta, UUID } from "../src/index.js"

describe("MemberOf and membership types", () => {
  it("accepts the three forms and a members model with ranked roles", () => {
    type Members = Model<{ id: UUID; user_id: UUID; org_id: UUID; role: string }, {
      membership: { user: "user_id"; group: "org_id"; role: "role"; roles: ["member", "admin"] }
      access: { read: MemberOf<"org_id"> }
    }>
    type Doc = Model<{ id: UUID; org_id: UUID }, {
      access: { read: MemberOf<"org_id", "writer">; update: MemberOf<"org_id", "writer", "org_members"> }
    }>
    expectTypeOf<Members>().not.toBeNever()
    expectTypeOf<Doc>().not.toBeNever()
  })

  it("carries the column, minimum role and table in its shape", () => {
    expectTypeOf<MemberOf<"org_id", "writer", "org_members">>().toMatchTypeOf<{
      readonly column: "org_id"
      readonly minRole: "writer"
      readonly table: "org_members"
    }>()
  })

  it("types membership on the model meta, with role and roles optional", () => {
    expectTypeOf<NonNullable<ModelMeta<Record<string, unknown>>["membership"]>>().toEqualTypeOf<{
      user: string
      group: string
      role?: string
      roles?: readonly string[]
    }>()
  })
})
