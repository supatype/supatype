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

  it("serves no publish tool for a model that is not versioned, whatever it exposes", () => {
    expect(appMcpTools(app({ ...TASK, versions: false })).map((t) => t.name)).not.toContain("task_publish")
  })

  it("starts tool names with the table when the model has no prefix", () => {
    expect(appMcpTools(app({ ...TASK, tool_prefix: "", operations: ["read"] })).map((t) => t.name)).toEqual(["whoami", "task_list", "task_get"])
    expect(appMcpTools(app({ ...TASK, tool_prefix: "", table: "todos", operations: ["read"] })).map((t) => t.name)).toEqual(["whoami", "todos_list", "todos_get"])
  })
})

// Everything below is the app MCP server's own text and shapes (supatype-auth internal/mcp/appmcp:
// schemas.go, output.go, tools.go, server.go). The server is authoritative, so each expectation is
// copied from it and a change on either side has to change both.

describe("annotations", () => {
  it("states what the server sets: read-only reads, idempotent updates, destructive deletes, and a closed world", () => {
    expect(tool("task_list").annotations).toEqual({ readOnlyHint: true, openWorldHint: false })
    expect(tool("task_get").annotations).toEqual({ readOnlyHint: true, openWorldHint: false })
    expect(tool("task_create").annotations).toEqual({ destructiveHint: false, openWorldHint: false })
    expect(tool("task_update").annotations).toEqual({ idempotentHint: true, destructiveHint: false, openWorldHint: false })
    expect(tool("task_delete").annotations).toEqual({ destructiveHint: true, openWorldHint: false })
    expect(tool("task_publish").annotations).toEqual({ destructiveHint: false, openWorldHint: false })
    expect(tool("whoami").annotations).toEqual({ readOnlyHint: true, openWorldHint: false })
  })
})

describe("descriptions", () => {
  const D = "A to-do item that belongs to the signed-in user"

  it("words each tool as the server does", () => {
    expect(tool("task_list").description).toBe(`List Task records you can see, filtered, ordered and paged (limit 1 to 100). ${D}`)
    expect(tool("task_get").description).toBe(`Get one Task record by its key. ${D}`)
    expect(tool("task_create").description).toBe(`Create a Task record. ${D}`)
    expect(tool("task_update").description).toBe(`Change fields of one Task record by its key. Give the key and at least one field. ${D}`)
    expect(tool("task_delete").description).toBe(`Delete one Task record by its key. This cannot be undone. ${D}`)
    expect(tool("task_publish").description).toBe(`Publish a Task record, making its latest draft live. ${D}`)
    expect(tool("whoami").description).toBe(
      "Who is signed in: the user's id and email, and what this connection may do. Call it to know whose data you are working with.",
    )
  })

  it("does not add a size note the server does not say", () => {
    for (const name of ["task_list", "task_get"]) expect(tool(name).description).not.toContain("131072")
    expect(APP_MCP_MAX_OUTPUT_BYTES).toBe(131072)
  })
})

describe("list input", () => {
  const props = () => tool("task_list").inputSchema.properties
  const HINT = "<operator>.<value> with the operator one of eq, neq, gt, gte, lt, lte, like, ilike, is, in, cs, cd, for example eq.value or in.(a,b)"

  it("words filter, order, limit, offset and cursor as the server does", () => {
    expect(tool("task_list").inputSchema.required).toBeUndefined()
    expect(Object.keys(props())).toEqual(["filter", "order", "limit", "offset", "cursor"])
    expect(props()["order"]).toEqual({ type: "string", description: "a field name with an optional .asc or .desc" })
    expect(props()["limit"]).toEqual({ type: "integer", minimum: 1, maximum: 100, description: "records to return, 1 to 100. Default 20" })
    expect(props()["offset"]).toEqual({ type: "integer", minimum: 0, description: "records to skip, for paging" })
    expect(props()["cursor"]).toEqual({
      type: "string",
      description: "nextCursor from the previous answer, to get the records after it. Not with offset. Valid for 15 minutes, with the same filter and order",
    })
    expect(props()["filter"]).toMatchObject({
      type: "object",
      additionalProperties: false,
      description: "field to filter on, as <operator>.<value>. Filters are combined with AND",
    })
  })

  it("filters on every exposed field, a field with a read rule included", () => {
    expect(Object.keys(props()["filter"]?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
  })

  it("gives a field with no description the operator hint alone, naming the operators", () => {
    const filter = props()["filter"]?.properties ?? {}
    expect(filter["title"]).toEqual({ type: "string", description: HINT })
  })

  it("puts the field's description first, with a full stop added only when it has none", () => {
    const described = { ...TASK, fields: [field("status", { description: "open or done" }), field("note", { description: "Free text." })] }
    const filter = tool("task_list", [described]).inputSchema.properties["filter"]?.properties ?? {}
    expect(filter["status"]?.description).toBe(`open or done. ${HINT}`)
    expect(filter["note"]?.description).toBe(`Free text. ${HINT}`)
  })
})

describe("output schemas", () => {
  const outputOf = (name: string) => tool(name).outputSchema

  it("describes get as { record: <row> } with no additionalProperties on the envelope", () => {
    const schema = outputOf("task_get")
    expect(Object.keys(schema ?? {}).sort()).toEqual(["properties", "required", "type"])
    expect(schema?.required).toEqual(["record"])
    expect(Object.keys(schema?.properties ?? {})).toEqual(["record"])
    expect(schema?.properties["record"]?.type).toBe("object")
  })

  it("lists every exposed field in a row, each typed as the type or null, closed to others", () => {
    const row = outputOf("task_get")?.properties["record"]
    expect(row?.additionalProperties).toBe(false)
    expect(Object.keys(row?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
    expect(row?.properties?.["points"]).toEqual({ type: ["integer", "null"] })
    expect(row?.properties?.["done"]).toEqual({ type: ["boolean", "null"] })
    expect(row?.properties?.["score"]).toEqual({ type: ["number", "null"] })
    expect(row?.properties?.["tags"]).toEqual({ type: ["array", "null"] })
    expect(row?.properties?.["meta"]).toEqual({})
  })

  it("appends null to an enum and keeps the developer's description", () => {
    const row = outputOf("task_get")?.properties["record"]
    expect(row?.properties?.["status"]).toEqual({ type: ["string", "null"], enum: ["open", "done", null], description: "open or done" })
  })

  it("describes list as the server does", () => {
    const schema = outputOf("task_list")
    expect(schema?.additionalProperties).toBeUndefined()
    expect(schema?.required).toEqual(["records"])
    expect(Object.keys(schema?.properties ?? {})).toEqual(["records", "count", "nextCursor", "order", "truncated", "note"])
    expect(schema?.properties["records"]).toMatchObject({ type: "array", items: { type: "object", additionalProperties: false } })
    expect(schema?.properties["count"]).toEqual({ type: "integer", description: "records matching the filter, ignoring limit and offset" })
    expect(schema?.properties["nextCursor"]).toEqual({
      type: ["string", "null"],
      description: "pass as cursor for the next page, null when there is no more or the list cannot be continued with a cursor. Absent when the call used offset",
    })
    expect(schema?.properties["order"]).toEqual({ type: "string", description: "the order used, given when the call named none" })
    expect(schema?.properties["truncated"]).toEqual({ type: "boolean", description: "true when records were left off to fit the size cap" })
    expect(schema?.properties["note"]).toEqual({ type: "string", description: "present when the answer was cut or cannot be continued with a cursor" })
  })

  it("gives the other tools no output schema", () => {
    for (const name of ["whoami", "task_create", "task_update", "task_delete", "task_publish"]) expect(outputOf(name)).toBeUndefined()
  })
})

describe("input schemas", () => {
  it("asks get for the key only, described as the key", () => {
    expect(tool("task_get").inputSchema).toEqual({
      type: "object",
      properties: { id: { type: "string", description: "the record's key" } },
      required: ["id"],
      additionalProperties: false,
    })
  })

  it("types create from the writable fields, required where the model requires them, with no array items", () => {
    const schema = tool("task_create").inputSchema
    expect(Object.keys(schema.properties)).toEqual(["title", "status", "points", "tags", "meta", "done", "score"])
    expect(schema.required).toEqual(["title", "status"])
    expect(schema.properties["status"]).toEqual({ type: "string", enum: ["open", "done"], description: "open or done" })
    expect(schema.properties["points"]).toEqual({ type: "integer" })
    expect(schema.properties["tags"]).toEqual({ type: "array" })
    expect(schema.properties["done"]).toEqual({ type: "boolean" })
    expect(schema.properties["meta"]).toEqual({})
  })

  it("reads a Postgres type name as the server does: case and spaces ignored, _name and name[] arrays, double precision a number", () => {
    const typed = (type: string) => tool("task_create", [{ ...TASK, fields: [field("v", { type })] }]).inputSchema.properties["v"]
    expect(typed(" INT4 ")).toEqual({ type: "integer" })
    expect(typed("_text")).toEqual({ type: "array" })
    expect(typed("double precision")).toEqual({ type: "number" })
    expect(typed("money")).toEqual({ type: "number" })
    expect(typed("timestamptz")).toEqual({ type: "string" })
    expect(typed("JSON")).toEqual({})
  })

  it("asks update for the key and the writable fields that are not the key, only the key required", () => {
    const schema = tool("task_update").inputSchema
    expect(Object.keys(schema.properties)).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
    expect(schema.required).toEqual(["id"])
  })

  it("leaves a writable key column out of the update's fields, keeping it as the key", () => {
    const chosen = { ...TASK, fields: [field("id", { type: "uuid", writable: true }), field("title")] }
    const schema = tool("task_update", [chosen]).inputSchema
    expect(Object.keys(schema.properties)).toEqual(["id", "title"])
    expect(schema.properties["id"]).toEqual({ type: "string", description: "the record's key" })
  })

  it("keeps a key field's own description and enum", () => {
    const keyed = { ...TASK, fields: [field("code", { enum: ["a", "b"], description: "the code" })], key: ["code"] }
    expect(tool("task_get", [keyed]).inputSchema.properties["code"]).toEqual({ type: "string", enum: ["a", "b"], description: "the code" })
  })

  it("asks delete to confirm unless the model lifts it", () => {
    expect(tool("task_delete").inputSchema.properties["confirm"]).toEqual({ type: "boolean", description: "must be true: deleting cannot be undone" })
    expect(tool("task_delete").inputSchema.required).toEqual(["id", "confirm"])
    const lifted = tool("task_delete", [{ ...TASK, confirm_delete: false }])
    expect(Object.keys(lifted.inputSchema.properties)).toEqual(["id"])
    expect(lifted.inputSchema.required).toEqual(["id"])
  })

  it("asks publish for the key and optional locales", () => {
    expect(tool("task_publish").inputSchema).toEqual({
      type: "object",
      properties: {
        id: { type: "string", description: "the record's key" },
        locales: { type: "array", items: { type: "string" }, description: "the locales to publish. Default all" },
      },
      required: ["id"],
      additionalProperties: false,
    })
  })

  it("types a key the fields do not hold as a string", () => {
    const keyless = { ...TASK, fields: [field("title")], operations: ["read"] as ManifestMcpModel["operations"] }
    expect(tool("task_get", [keyless]).inputSchema.properties["id"]).toEqual({ type: "string", description: "the record's key" })
  })
})

describe("a model with no key", () => {
  const NOKEY: ManifestMcpModel = { ...TASK, key: [] }

  it("still serves its tools as the server does, with no key property and nothing required; the server refuses the single-record calls", () => {
    expect(tool("task_get", [NOKEY]).inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: false })
    expect(tool("task_delete", [{ ...NOKEY, confirm_delete: false }]).inputSchema.required).toBeUndefined()
    expect(tool("task_update", [NOKEY]).inputSchema.required).toBeUndefined()
    expect(tool("task_list", [NOKEY]).inputSchema.properties["cursor"]).toBeDefined()
  })
})
