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

  it("is keyed by a HasMany field of the model", () => {
    expectTypeOf<typeof base & { children: { fields: { ops: ["create", "update", "delete"]; max: 50; via: "interface" } } }>().toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { fields: { ops: ["create"] } } }>().toExtend<ParentMcp>()
  })

  it("refuses a key that is not a HasMany field", () => {
    expectTypeOf<typeof base & { children: { name: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { owner: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { tags: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { main: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { nope: { ops: ["create"] } } }>().not.toExtend<ParentMcp>()
  })

  it("needs ops, and only create, update and delete in it", () => {
    expectTypeOf<typeof base & { children: { fields: { max: 5 } } }>().not.toExtend<ParentMcp>()
    expectTypeOf<typeof base & { children: { fields: { ops: ["publish"] } } }>().not.toExtend<ParentMcp>()
  })

  it("is optional", () => {
    expectTypeOf<undefined>().toExtend<ParentMcp["children"]>()
  })
})
