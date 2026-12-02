import { describe, expectTypeOf, it } from "vitest"
import type { McpOperation, ModelMcpOptions, ModelMeta } from "../src/index.js"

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
