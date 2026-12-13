import { describe, expectTypeOf, it } from "vitest"
import type { HasMany, HasOne, ManyToMany, McpOperation, ModelMcpOptions, ModelMeta, RelatedTo } from "../src/index.js"

type Fields = { id: string; title: string; status: string }
type Mcp = NonNullable<ModelMeta<Fields>["mcp"]>

describe("ModelMeta.mcp", () => {
  it("is the model's MCP options, typed by its own fields", () => {
    expectTypeOf<Mcp>().toEqualTypeOf<ModelMcpOptions<Fields>>()
  })

  it("names the five operations", () => {
    expectTypeOf<McpOperation>().toEqualTypeOf<"read" | "create" | "update" | "delete" | "publish">()
  })

  it("needs a description and the operations to expose", () => {
    expectTypeOf<{ description: "A task"; expose: ["read"] }>().toExtend<Mcp>()
    expectTypeOf<{ expose: ["read"] }>().not.toExtend<Mcp>()
    expectTypeOf<{ description: "A task" }>().not.toExtend<Mcp>()
  })

  it("refuses an operation that does not exist", () => {
    expectTypeOf<{ description: "A task"; expose: ["archive"] }>().not.toExtend<Mcp>()
  })

  it("limits fields.only and fields.describe to the model's own fields", () => {
    expectTypeOf<{ description: "t"; expose: ["read"]; fields: { only: ["id", "title"] } }>().toExtend<Mcp>()
    expectTypeOf<{ description: "t"; expose: ["read"]; fields: { only: ["nope"] } }>().not.toExtend<Mcp>()
    expectTypeOf<{ description: "t"; expose: ["read"]; fields: { describe: { status: "open or done" } } }>().toExtend<Mcp>()
    expectTypeOf<{ description: "t"; expose: ["read"]; fields: { describe: { nope: "x" } } }>().not.toExtend<Mcp>()
  })

  it("takes confirmDelete only as false", () => {
    expectTypeOf<{ description: "t"; expose: ["delete"]; confirmDelete: false }>().toExtend<Mcp>()
    expectTypeOf<{ description: "t"; expose: ["delete"]; confirmDelete: true }>().not.toExtend<Mcp>()
  })
})

describe("ModelMcpOptions.upsertKey", () => {
  it("names one of the model's own fields", () => {
    expectTypeOf<{ description: "t"; expose: ["create", "update"]; upsertKey: "title" }>().toExtend<Mcp>()
    expectTypeOf<{ description: "t"; expose: ["create", "update"]; upsertKey: "nope" }>().not.toExtend<Mcp>()
  })

  it("is optional", () => {
    expectTypeOf<Mcp["upsertKey"]>().toEqualTypeOf<"id" | "title" | "status" | undefined>()
  })
})

describe("ModelMcpOptions.children", () => {
  type Child = { id: string }
  type ParentFields = {
    id: string
    name: string
    fields: HasMany<Child>
    owner: RelatedTo<Child>
    tags: ManyToMany<Child>
    main: HasOne<Child>
  }
  type ParentMcp = NonNullable<ModelMeta<ParentFields>["mcp"]>
  const base = { description: "t", expose: ["read", "create", "update"] } as const

  it("is keyed by a HasMany or HasOne field of the model", () => {
    expectTypeOf<typeof base & { children: { fields: { ops: ["create", "update", "delete"]; max: 50; via: "interface" } } }>().toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { fields: { ops: ["create"] } } }>().toExtend<ParentMcp>()
  })

  it("refuses a key that is not a HasMany or HasOne field", () => {
    expectTypeOf<typeof base & { children: { name: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { owner: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { tags: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { name: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { nope: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
  })

  it("needs ops, and only create, update and delete in it", () => {
    expectTypeOf<typeof base & { children: { fields: { max: 5 } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { fields: { ops: ["publish"] } } }>().not.toExtend<ParentMcp>()
  })

  it("is optional", () => {
    expectTypeOf<undefined>().toExtend<ParentMcp["children"]>()
  })

  it("takes true to opt in to the model's children", () => {
    expectTypeOf<typeof base & { children: true }>().toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: false }>().not.toExtend<ParentMcp>()
  })
})

describe("ModelMeta.children", () => {
  type Child = { id: string }
  type ParentFields = {
    id: string
    name: string
    fields: HasMany<Child>
    owner: RelatedTo<Child>
    tags: ManyToMany<Child>
    main: HasOne<Child>
  }
  type Children = NonNullable<ModelMeta<ParentFields>["children"]>

  it("is keyed by a HasMany or HasOne field of the model", () => {
    expectTypeOf<{ fields: { ops: ["create", "update", "delete"]; max: 50; via: "interface" } }>().toExtend<Children>()
    expectTypeOf<{ fields: { ops: ["create"] } }>().toExtend<Children>()
  })

  it("refuses a key that is not a HasMany or HasOne field", () => {
    expectTypeOf<{ name: { ops: ["create"] } }>().not.toExtend<Children>()
    expectTypeOf<{ owner: { ops: ["create"] } }>().not.toExtend<Children>()
    expectTypeOf<{ tags: { ops: ["create"] } }>().not.toExtend<Children>()
    expectTypeOf<{ name: { ops: ["create"] } }>().not.toExtend<Children>()
    expectTypeOf<{ nope: { ops: ["create"] } }>().not.toExtend<Children>()
  })

  it("needs ops, and only create, update and delete in it", () => {
    expectTypeOf<{ fields: { max: 5 } }>().not.toExtend<Children>()
    expectTypeOf<{ fields: { ops: ["publish"] } }>().not.toExtend<Children>()
  })

  it("takes the same entries as the deprecated object form of mcp.children", () => {
    type Legacy = Exclude<NonNullable<ModelMeta<ParentFields>["mcp"]>["children"], true | undefined>
    expectTypeOf<Legacy>().toEqualTypeOf<Children>()
  })

  it("is optional", () => {
    expectTypeOf<undefined>().toExtend<ModelMeta<ParentFields>["children"]>()
  })
})
