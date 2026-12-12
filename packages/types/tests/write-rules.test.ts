import { describe, expectTypeOf, it } from "vitest"
import type {
  CreatedBy,
  HasMany,
  HasOne,
  Immutable,
  ManyToMany,
  Model,
  ModelMeta,
  ModelVersionsOptions,
  Optional,
  Owner,
  RelatedTo,
  RelatedToOptions,
  UpdatedBy,
  UUID,
} from "../src/index.js"

describe("Immutable<F>", () => {
  it("wraps any field and reads as the field on the row", () => {
    type Row = Model<{ id: UUID; organization_id: Immutable<UUID>; name: string }>
    expectTypeOf<Row["organization_id"]>().toEqualTypeOf<UUID>()
  })

  it("stacks with Optional without changing nullability", () => {
    type Row = Model<{ id: UUID; note: Immutable<Optional<string>> }>
    expectTypeOf<Row["note"]>().toEqualTypeOf<string | null | undefined>()
  })
})

describe("CreatedBy and UpdatedBy", () => {
  it("are strings on the row, with the auth user id options", () => {
    type Row = Model<{ id: UUID; created_by: CreatedBy; updated_by: UpdatedBy }>
    expectTypeOf<Row["created_by"]>().toExtend<string>()
    expectTypeOf<Row["updated_by"]>().toExtend<string>()
    expectTypeOf<CreatedBy<{ onDelete: "cascade" }>>().toExtend<string>()
  })

  it("take onDelete alone", () => {
    // @ts-expect-error an auth user id takes onDelete alone
    type Bad = CreatedBy<{ generated: "x" }>
    expectTypeOf<Bad>().not.toBeNever()
  })

  it("are owner columns", () => {
    type Doc = Model<{ id: UUID; created_by: CreatedBy; edited_by: UpdatedBy }>
    expectTypeOf<Owner<Doc, "created_by">>().not.toBeNever()
    expectTypeOf<Owner<Doc, "edited_by">>().not.toBeNever()
  })
})

describe("RelatedTo inheritFrom", () => {
  it("names another relation of the model", () => {
    expectTypeOf<{ inheritFrom: "interface" }>().toExtend<RelatedToOptions>()
    expectTypeOf<RelatedTo<{ id: string }, { inheritFrom: "interface" }>>().not.toBeNever()
  })

  it("is a string, nothing else", () => {
    expectTypeOf<{ inheritFrom: 3 }>().not.toExtend<RelatedToOptions>()
  })
})

describe("ModelMeta.children with HasOne", () => {
  type Child = { id: string }
  type ParentFields = {
    id: string
    name: string
    fields: HasMany<Child>
    owner: RelatedTo<Child>
    tags: ManyToMany<Child>
    detail: HasOne<Child>
  }
  type Children = NonNullable<ModelMeta<ParentFields>["children"]>

  it("takes a HasOne field with create and update", () => {
    expectTypeOf<{ detail: { ops: ["create", "update"] } }>().toExtend<Children>()
    expectTypeOf<{ detail: { ops: ["create"]; via: "entity" } }>().toExtend<Children>()
  })

  it("refuses delete and max on a HasOne entry", () => {
    expectTypeOf<{ detail: { ops: ["delete"] } }>().not.toExtend<Children>()
    expectTypeOf<{ detail: { ops: ["create"]; max: 1 } }>().not.toExtend<Children>()
  })

  it("keeps a HasMany entry as it was, and mixes both", () => {
    expectTypeOf<{ fields: { ops: ["create", "update", "delete"]; max: 50 }; detail: { ops: ["update"] } }>().toExtend<Children>()
  })

  it("still refuses relations that are not children", () => {
    expectTypeOf<{ owner: { ops: ["create"] } }>().not.toExtend<Children>()
    expectTypeOf<{ tags: { ops: ["create"] } }>().not.toExtend<Children>()
  })
})

describe("ModelVersionsOptions include and labels", () => {
  type ParentFields = {
    id: string
    name: string
    fields: HasMany<{ id: string }>
    detail: HasOne<{ id: string }>
    owner: RelatedTo<{ id: string }>
  }
  type Versions = ModelVersionsOptions<ParentFields>

  it("include names HasMany and HasOne fields of the model", () => {
    expectTypeOf<{ include: ["fields", "detail"] }>().toExtend<Versions>()
    expectTypeOf<{ drafts: false; keep: 20; include: ["detail"]; labels: "semver" }>().toExtend<Versions>()
  })

  it("include refuses a field that is not a child relation", () => {
    expectTypeOf<{ include: ["name"] }>().not.toExtend<Versions>()
    expectTypeOf<{ include: ["owner"] }>().not.toExtend<Versions>()
    expectTypeOf<{ include: ["nope"] }>().not.toExtend<Versions>()
  })

  it("labels takes semver only", () => {
    expectTypeOf<{ labels: "calver" }>().not.toExtend<Versions>()
  })

  it("is read from the model's own fields on ModelMeta", () => {
    type Meta = NonNullable<ModelMeta<ParentFields>["versions"]>
    expectTypeOf<{ include: ["fields"] }>().toExtend<Meta>()
    expectTypeOf<{ include: ["name"] }>().not.toExtend<Meta>()
  })
})
