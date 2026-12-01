import { describe, expectTypeOf, it } from "vitest"
import type {
  LoggedIn,
  McpFunctionTool,
  McpSqlInputType,
  McpSqlTool,
  McpTool,
  McpToolInput,
  McpToolInputValue,
  Owner,
  Role,
} from "../src/index.js"

type Summarise = McpTool<{
  name: "summarise_week"
  description: "Summarise the signed-in user's tasks finished in the last seven days"
  function: "summarise-week"
  input: { since?: string }
  describe: { since: "ISO date to start from. Default: seven days ago" }
  access: LoggedIn
  readOnly: true
}>

type Impact = McpTool<{
  name: "entity_impact"
  description: "Which projects and tasks depend on an entity"
  input: { entity_id: string }
  inputTypes: { entity_id: "uuid" }
  access: LoggedIn
  readOnly: true
  sql: "select 1"
}>

describe("McpToolInputValue", () => {
  it("takes JSON-like values", () => {
    expectTypeOf<string>().toExtend<McpToolInputValue>()
    expectTypeOf<number>().toExtend<McpToolInputValue>()
    expectTypeOf<boolean>().toExtend<McpToolInputValue>()
    expectTypeOf<null>().toExtend<McpToolInputValue>()
    expectTypeOf<string[]>().toExtend<McpToolInputValue>()
    expectTypeOf<{ a: string; b: number[] }>().toExtend<McpToolInputValue>()
  })

  it("refuses a Date, a function and a class instance", () => {
    class Point {
      x = 1
      move(): void {}
    }
    expectTypeOf<Date>().not.toExtend<McpToolInputValue>()
    expectTypeOf<() => void>().not.toExtend<McpToolInputValue>()
    expectTypeOf<Point>().not.toExtend<McpToolInputValue>()
    expectTypeOf<{ since: Date }>().not.toExtend<McpToolInput>()
    expectTypeOf<{ run: () => void }>().not.toExtend<McpToolInput>()
    expectTypeOf<{ at: Point }>().not.toExtend<McpToolInput>()
    expectTypeOf<{ since?: string; tags: string[] }>().toExtend<McpToolInput>()
  })
})

describe("McpTool", () => {
  it("accepts a function tool and a SQL tool", () => {
    expectTypeOf<Summarise>().toExtend<McpFunctionTool<{ since?: string }>>()
    expectTypeOf<Impact>().toExtend<McpSqlTool<{ entity_id: string }>>()
  })

  it("marks the declaration so it cannot be mistaken for another type", () => {
    expectTypeOf<Summarise["__mcpTool"]>().toEqualTypeOf<true>()
    expectTypeOf<{ name: "x" }>().not.toExtend<McpTool<McpFunctionTool<McpToolInput>>>()
  })

  it("needs a description and an access rule", () => {
    expectTypeOf<{
      name: "t"
      function: "t"
      input: {}
      access: LoggedIn
      readOnly: true
    }>().not.toExtend<McpFunctionTool<{}>>()
    expectTypeOf<{
      name: "t"
      description: "d"
      function: "t"
      input: {}
      readOnly: true
    }>().not.toExtend<McpFunctionTool<{}>>()
  })

  it("takes the rules a tool can judge without a row, and refuses Owner", () => {
    expectTypeOf<{
      name: "t"
      description: "d"
      function: "t"
      input: {}
      access: Role<"admin">
      readOnly: true
    }>().toExtend<McpFunctionTool<{}>>()
    expectTypeOf<{
      name: "t"
      description: "d"
      function: "t"
      input: {}
      access: Owner<"user_id">
      readOnly: true
    }>().not.toExtend<McpFunctionTool<{}>>()
  })

  it("takes destructive and confirm: false only on a function tool", () => {
    expectTypeOf<{
      name: "t"
      description: "d"
      function: "t"
      input: {}
      access: LoggedIn
      readOnly: false
      destructive: true
      confirm: false
    }>().toExtend<McpFunctionTool<{}>>()
    expectTypeOf<{
      name: "t"
      description: "d"
      function: "t"
      input: {}
      access: LoggedIn
      readOnly: false
      confirm: true
    }>().not.toExtend<McpFunctionTool<{}>>()
  })

  it("makes a SQL tool read-only", () => {
    expectTypeOf<{
      name: "t"
      description: "d"
      input: {}
      access: LoggedIn
      readOnly: false
      sql: "select 1"
    }>().not.toExtend<McpSqlTool<{}>>()
  })

  it("limits describe and inputTypes to the tool's own inputs", () => {
    expectTypeOf<{
      name: "t"
      description: "d"
      input: { id: string }
      describe: { nope: "x" }
      access: LoggedIn
      readOnly: true
      sql: "select 1"
    }>().not.toExtend<McpSqlTool<{ id: string }>>()
    expectTypeOf<{
      name: "t"
      description: "d"
      input: { id: string }
      inputTypes: { nope: "uuid" }
      access: LoggedIn
      readOnly: true
      sql: "select 1"
    }>().not.toExtend<McpSqlTool<{ id: string }>>()
  })

  it("names the Postgres types a SQL input may take", () => {
    expectTypeOf<McpSqlInputType>().toEqualTypeOf<
      "text" | "uuid" | "integer" | "bigint" | "numeric" | "boolean" | "date" | "timestamptz" | "jsonb"
    >()
  })
})
