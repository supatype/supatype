import { describe, expect, it } from "vitest"
import type { ManifestMcpApp, ManifestMcpField, ManifestMcpModel } from "../src/manifest-maps.js"
import { APP_MCP_MAX_OUTPUT_BYTES, APP_MCP_TOOL_WARNING_THRESHOLD, appMcpTools } from "../src/mcp-app-tools.js"

// The tool list the app MCP serves (plan 3.3): one set per exposed model, typed from the manifest's
// fields, plus `whoami`. `push` counts them and the developer MCP previews them from this.

const field = (name: string, extra: Partial<ManifestMcpField> = {}): ManifestMcpField => ({
  name,
  type: "text",
  readable: true,
  writable: true,
  required: false,
  enum: null,
  description: null,
  ...extra,
})

const TASK: ManifestMcpModel = {
  model: "Task",
  schema: "public",
  table: "task",
  description: "A to-do item that belongs to the signed-in user",
  tool_prefix: "task",
  operations: ["read", "create", "update", "delete", "publish"],
  key: ["id"],
  fields: [
    field("id", { type: "uuid", writable: false }),
    field("title", { required: true }),
    field("status", { required: true, enum: ["open", "done"], description: "open or done" }),
    field("points", { type: "int4" }),
    field("tags", { type: "text[]" }),
    field("meta", { type: "jsonb" }),
    field("done", { type: "bool" }),
    field("score", { type: "numeric", readable: false }),
  ],
  confirm_delete: true,
  versions: true,
}

const app = (...models: ManifestMcpModel[]): ManifestMcpApp => ({
  enabled: true,
  dynamic_registration: true,
  disabled_operations: {},
  models,
})

const tool = (name: string, models: ManifestMcpModel[] = [TASK]) => {
  const found = appMcpTools(app(...models)).find((candidate) => candidate.name === name)
  if (found === undefined) throw new Error(`no tool ${name}`)
  return found
}

describe("which tools exist", () => {
  it("is just whoami for a project with no exposed model", () => {
    expect(appMcpTools(app()).map((t) => t.name)).toEqual(["whoami"])
  })

  it("names one tool per exposed operation, read being two", () => {
    expect(appMcpTools(app(TASK)).map((t) => t.name)).toEqual([
      "whoami",
      "task_list",
      "task_get",
      "task_create",
      "task_update",
      "task_delete",
      "task_publish",
    ])
    expect(appMcpTools(app({ ...TASK, operations: ["read"] })).map((t) => t.name)).toEqual(["whoami", "task_list", "task_get"])
    expect(appMcpTools(app({ ...TASK, operations: ["update"] })).map((t) => t.name)).toEqual(["whoami", "task_update"])
  })

  it("starts each model's tools with its prefix", () => {
    expect(appMcpTools(app({ ...TASK, tool_prefix: "todo", operations: ["read"] })).map((t) => t.name)).toEqual(["whoami", "todo_list", "todo_get"])
  })

  it("warns above 40 tools", () => {
    expect(APP_MCP_TOOL_WARNING_THRESHOLD).toBe(40)
  })
})

describe("annotations", () => {
  it("marks reads read-only, updates idempotent and deletes destructive", () => {
    expect(tool("task_list").annotations).toEqual({ readOnlyHint: true })
    expect(tool("task_get").annotations).toEqual({ readOnlyHint: true })
    expect(tool("task_create").annotations).toEqual({})
    expect(tool("task_update").annotations).toEqual({ idempotentHint: true })
    expect(tool("task_delete").annotations).toEqual({ destructiveHint: true })
    expect(tool("task_publish").annotations).toEqual({})
    expect(tool("whoami").annotations).toEqual({ readOnlyHint: true })
  })
})

describe("paging and the output cap", () => {
  it("offers a cursor next to offset, and says to prefer it for large models, how long it lasts and who it is bound to", () => {
    const { cursor, offset } = tool("task_list").inputSchema.properties
    expect(cursor?.type).toBe("string")
    expect(cursor?.description).toContain("nextCursor")
    expect(cursor?.description).toContain("15 minutes")
    expect(cursor?.description).toContain("signed-in user and client")
    expect(cursor?.description).toContain("not with offset")
    expect(offset?.description).toContain("cursor")
  })

  it("says what order does when none is given", () => {
    expect(tool("task_list").inputSchema.properties["order"]?.description).toContain("key ascending")
  })

  it("states the output cap in bytes on list, get and the description of list", () => {
    expect(APP_MCP_MAX_OUTPUT_BYTES).toBe(131072)
    for (const name of ["task_list", "task_get"]) expect(tool(name).description).toContain("131072 bytes")
    expect(tool("task_list").description).toContain("truncated")
    expect(tool("task_list").description).toContain("nextCursor")
  })

  it("does not state the cap on tools that do not read", () => {
    expect(tool("task_create").description).not.toContain("131072")
  })
})

describe("filter hints", () => {
  it("gives each filter property the field's description, then the operator hint", () => {
    const filter = tool("task_list").inputSchema.properties["filter"]?.properties ?? {}
    expect(filter["status"]?.description).toBe("open or done. Written <operator>.<value>, such as eq.open.")
  })

  it("gives a field with no description the operator hint alone", () => {
    const filter = tool("task_list").inputSchema.properties["filter"]?.properties ?? {}
    expect(filter["title"]?.description).toBe("Written <operator>.<value>, such as eq.open.")
  })
})

describe("output schemas", () => {
  const outputOf = (name: string) => tool(name).outputSchema

  it("describes get as { record: <row> }, the row holding one property per readable field with its description", () => {
    const schema = outputOf("task_get")
    expect(schema).toMatchObject({ type: "object", required: ["record"], additionalProperties: false })
    const row = schema?.properties["record"]
    expect(row?.type).toBe("object")
    expect(Object.keys(row?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done"])
    expect(row?.properties?.["status"]).toEqual({ type: "string", enum: ["open", "done"], description: "open or done" })
    expect(row?.properties?.["points"]).toEqual({ type: "integer" })
  })

  it("describes list as records, an optional count, nextCursor string or null, and the optional truncated, order and note", () => {
    const schema = outputOf("task_list")
    expect(Object.keys(schema?.properties ?? {})).toEqual(["records", "count", "nextCursor", "order", "truncated", "note"])
    expect(schema?.required).toEqual(["records", "nextCursor"])
    expect(schema?.properties["records"]).toMatchObject({ type: "array", items: { type: "object" } })
    expect(Object.keys(schema?.properties["records"]?.items?.properties ?? {})).toContain("status")
    expect(schema?.properties["nextCursor"]?.type).toEqual(["string", "null"])
    expect(schema?.properties["truncated"]?.type).toBe("boolean")
  })

  it("gives the other tools no output schema", () => {
    for (const name of ["whoami", "task_create", "task_update", "task_delete", "task_publish"]) expect(outputOf(name)).toBeUndefined()
  })
})

describe("input schemas", () => {
  it("types list from the model: a filter per readable column, order, limit 1 to 100, offset", () => {
    const schema = tool("task_list").inputSchema
    expect(schema.required).toBeUndefined()
    expect(Object.keys(schema.properties)).toEqual(["filter", "order", "limit", "offset", "cursor"])
    expect(schema.properties["limit"]).toMatchObject({ type: "integer", minimum: 1, maximum: 100 })
    expect(schema.properties["offset"]).toMatchObject({ type: "integer", minimum: 0 })
    expect(schema.properties["filter"]).toMatchObject({ type: "object", additionalProperties: false })
    expect(Object.keys(schema.properties["filter"]?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done"])
  })

  it("asks get for the key only", () => {
    expect(tool("task_get").inputSchema).toMatchObject({ properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false })
  })

  it("types create from the writable fields, required where the model requires them", () => {
    const schema = tool("task_create").inputSchema
    expect(Object.keys(schema.properties)).toEqual(["title", "status", "points", "tags", "meta", "done", "score"])
    expect(schema.required).toEqual(["title", "status"])
    expect(schema.properties["status"]).toEqual({ type: "string", enum: ["open", "done"], description: "open or done" })
    expect(schema.properties["points"]).toEqual({ type: "integer" })
    expect(schema.properties["tags"]).toEqual({ type: "array", items: { type: "string" } })
    expect(schema.properties["done"]).toEqual({ type: "boolean" })
    expect(schema.properties["meta"]).toEqual({})
  })

  it("asks update for the key and any writable field, none of them required", () => {
    const schema = tool("task_update").inputSchema
    expect(Object.keys(schema.properties)).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
    expect(schema.required).toEqual(["id"])
    expect(tool("task_update").description).toContain("at least one field")
  })

  it("asks delete to confirm unless the model lifts it", () => {
    expect(tool("task_delete").inputSchema).toMatchObject({ properties: { id: {}, confirm: { type: "boolean" } }, required: ["id", "confirm"] })
    const lifted = tool("task_delete", [{ ...TASK, confirm_delete: false }])
    expect(Object.keys(lifted.inputSchema.properties)).toEqual(["id"])
    expect(lifted.inputSchema.required).toEqual(["id"])
  })

  it("asks publish for the key and optional locales", () => {
    expect(tool("task_publish").inputSchema).toMatchObject({
      properties: { id: {}, locales: { type: "array", items: { type: "string" } } },
      required: ["id"],
    })
  })

  it("leaves out a key the fields do not hold rather than guessing its type", () => {
    const keyless = { ...TASK, fields: [field("title")], operations: ["read"] as ManifestMcpModel["operations"] }
    expect(tool("task_get", [keyless]).inputSchema.properties["id"]).toEqual({ type: "string" })
  })

  it("describes each tool for the agent from the developer's own words", () => {
    expect(tool("task_list").description).toMatch(/^List Task records. A to-do item that belongs to the signed-in user /)
    expect(tool("task_create").description).toBe("Create a Task. A to-do item that belongs to the signed-in user")
    expect(tool("whoami").description).toContain("signed-in user")
  })
})
