import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { isMcpAppMap, type ManifestMcpApp, type ManifestMcpChild, type ManifestMcpField, type ManifestMcpModel, type ManifestMcpTool } from "../src/manifest-maps.js"
import type { ToolAnnotations } from "../src/mcp-app-tools.js"
import { APP_MCP_MAX_OUTPUT_BYTES, APP_MCP_TOOL_WARNING_THRESHOLD, BULK_MAX_RECORDS, appMcpTools, childRelations, confirmsChildDeletes, customTool, modelMcpTools, titleOfToolName } from "../src/mcp-app-tools.js"

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures")

// The tool list the app MCP serves (plan 3.3): one set per exposed model, typed from the manifest's
// fields, plus `whoami`. `push` counts them and the developer MCP previews them from this.

const isWholeApp = (value: unknown): value is ManifestMcpApp => isMcpAppMap(value) && Object.keys(value).length > 0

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

/** The annotations a tool sets, less the title, which the titles tests cover. */
const hintsOf = (name: string, models?: ManifestMcpModel[]): Omit<ToolAnnotations, "title"> => {
  const found = tool(name, models)
  const { title, ...hints } = found.annotations
  expect(title).toBe(found.title)
  return hints
}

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
    expect(hintsOf("task_list")).toEqual({ readOnlyHint: true, openWorldHint: false })
    expect(hintsOf("task_get")).toEqual({ readOnlyHint: true, openWorldHint: false })
    expect(hintsOf("task_create")).toEqual({ destructiveHint: false, openWorldHint: false })
    expect(hintsOf("task_update")).toEqual({ idempotentHint: true, destructiveHint: false, openWorldHint: false })
    expect(hintsOf("task_delete")).toEqual({ destructiveHint: true, openWorldHint: false })
    expect(hintsOf("task_publish")).toEqual({ destructiveHint: false, openWorldHint: false })
    expect(hintsOf("whoami")).toEqual({ readOnlyHint: true, openWorldHint: false })
  })
})

describe("titles", () => {
  it("gives each tool the title the connectors directory needs, at the top level and in the annotations", () => {
    const titles = Object.fromEntries(appMcpTools(app(TASK)).map((t) => [t.name, t.title]))
    expect(titles).toEqual({
      whoami: "Who am I",
      task_list: "List Task records",
      task_get: "Get a Task record",
      task_create: "Create a Task record",
      task_update: "Update a Task record",
      task_delete: "Delete a Task record",
      task_publish: "Publish a Task record",
    })
  })

  it("says an before a model whose name starts with a vowel, in titles and in descriptions", () => {
    const tools = appMcpTools(app({ ...TASK, model: "Invoice" }))
    const titles = tools.map((t) => t.title)
    for (const verb of ["Get", "Create", "Update", "Delete", "Publish"]) expect(titles).toContain(`${verb} an Invoice record`)
    expect(tools.some((t) => t.description.startsWith("Create an Invoice record."))).toBe(true)
    expect(tools.some((t) => t.description.startsWith("Publish an Invoice record,"))).toBe(true)
    expect(JSON.stringify(tools)).not.toContain(" a Invoice")
  })

  it("never leaves a tool, generated or custom, without a title or with two different ones", () => {
    const manifest: unknown = JSON.parse(readFileSync(join(fixtures, "mcp-app-tools-manifest.json"), "utf8"))
    if (!isWholeApp(manifest)) throw new Error("the fixture is not a whole app manifest")
    const tools = appMcpTools(manifest)
    expect(tools.length).toBeGreaterThan(1)
    for (const t of tools) {
      expect(t.title, t.name).not.toBe("")
      expect(t.annotations.title, t.name).toBe(t.title)
    }
  })
})

describe("titleOfToolName", () => {
  it("spaces underscores and hyphens and capitalises only the first letter", () => {
    expect(titleOfToolName("summarise_week")).toBe("Summarise week")
    expect(titleOfToolName("close-sprint")).toBe("Close sprint")
    expect(titleOfToolName("entity_impact_v2")).toBe("Entity impact v2")
    expect(titleOfToolName("whoami")).toBe("Whoami")
    expect(titleOfToolName("getHTTPStatus")).toBe("GetHTTPStatus")
  })

  it("collapses runs of separators", () => {
    expect(titleOfToolName("a__b--c")).toBe("A b c")
  })

  it("falls back to the name when nothing but separators is left, so no tool is without a title", () => {
    expect(titleOfToolName("__")).toBe("__")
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
  const FILTER =
    "Each property filters that field, written <operator>.<value>, for example eq.value or in.(a,b). Operators: eq, neq, gt, gte, lt, lte, like, ilike, is, in, cs, cd. Filters are combined with AND"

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
      description: FILTER,
    })
  })

  it("filters on every exposed field, a field with a read rule included", () => {
    expect(Object.keys(props()["filter"]?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
  })

  it("says nothing on a field with no description of its own", () => {
    const filter = props()["filter"]?.properties ?? {}
    expect(filter["title"]).toEqual({ type: "string" })
  })

  it("puts only the field's own description on its filter", () => {
    const described = { ...TASK, fields: [field("status", { description: "open or done" }), field("note", { description: "Free text." })] }
    const filter = tool("task_list", [described]).inputSchema.properties["filter"]?.properties ?? {}
    expect(filter["status"]?.description).toBe("open or done")
    expect(filter["note"]?.description).toBe("Free text.")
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

  it("lists every exposed field in a row, each typed as the type or null, open to columns added since", () => {
    const row = outputOf("task_get")?.properties["record"]
    expect(row?.additionalProperties).toBeUndefined()
    expect(Object.keys(row?.properties ?? {})).toEqual(["id", "title", "status", "points", "tags", "meta", "done", "score"])
    expect(row?.properties?.["points"]).toEqual({ type: ["integer", "null"] })
    expect(row?.properties?.["done"]).toEqual({ type: ["boolean", "null"] })
    expect(row?.properties?.["score"]).toEqual({ type: ["number", "null"] })
    expect(row?.properties?.["tags"]).toEqual({ type: ["array", "null"] })
    expect(row?.properties?.["meta"]).toEqual({})
  })

  it("lists no allowed values, since a new one must not fail an answer", () => {
    const row = outputOf("task_get")?.properties["record"]
    expect(row?.properties?.["status"]).toEqual({ type: ["string", "null"], description: "open or done" })
  })

  const rowOf = (extra: Partial<ManifestMcpField>) =>
    tool("task_get", [{ ...TASK, fields: [field("size", extra)] }]).outputSchema?.properties["record"]?.properties?.["size"]

  it("names the known values in the description when it does not say them all", () => {
    expect(rowOf({ enum: ["small", "large"] })?.description).toBe("Known values: small, large")
    expect(rowOf({ enum: ["small", "large"], description: "How big." })?.description).toBe("How big. Known values: small, large")
  })

  it("leaves a long list of values out of the description", () => {
    expect(rowOf({ enum: Array.from({ length: 60 }, (_, index) => `value_${index}`) })).toEqual({ type: ["string", "null"] })
  })

  it("describes list as the server does", () => {
    const schema = outputOf("task_list")
    expect(schema?.additionalProperties).toBeUndefined()
    expect(schema?.required).toEqual(["records"])
    expect(Object.keys(schema?.properties ?? {})).toEqual(["records", "count", "nextCursor", "order", "truncated", "note"])
    expect(schema?.properties["records"]).toMatchObject({ type: "array", items: { type: "object" } })
    expect(schema?.properties["records"]?.items?.additionalProperties).toBeUndefined()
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
    expect(tool("task_delete").inputSchema.properties["confirm"]).toEqual({ type: "boolean", description: "true to confirm: deleting cannot be undone. Leave it out and a client that can ask the person will ask them" })
    expect(tool("task_delete").inputSchema.required).toEqual(["id"])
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

// Phase 3: custom tools and bulk upsert (spec sections 3 and 5).

describe("custom tools", () => {
  const FUNCTION_TOOL: ManifestMcpTool = {
    name: "close_sprint",
    description: "Close the sprint and archive its tasks",
    backing: { kind: "function", function: "close-sprint" },
    input: {
      type: "object",
      properties: { sprint: { type: "string", description: "the sprint's name" } },
      required: ["sprint"],
      additionalProperties: false,
    },
    access: { kind: "role", roles: ["admin"] },
    read_only: false,
    destructive: true,
    confirm: true,
    max_output_bytes: 4096,
  }

  const READ_TOOL: ManifestMcpTool = {
    ...FUNCTION_TOOL,
    name: "summarise_week",
    description: "Summarise the week",
    read_only: true,
    destructive: false,
    confirm: false,
    input: { type: "object", properties: {}, required: [], additionalProperties: false },
  }

  const withTools = (...tools: ManifestMcpTool[]): ManifestMcpApp => ({ ...app(TASK), tools })

  it("lists custom tools after the model tools, schema order kept", () => {
    const names = appMcpTools(withTools(FUNCTION_TOOL, READ_TOOL)).map((t) => t.name)
    expect(names).toEqual([
      "whoami",
      "task_list",
      "task_get",
      "task_create",
      "task_update",
      "task_delete",
      "task_publish",
      "close_sprint",
      "summarise_week",
    ])
  })

  it("lists them when no model is exposed", () => {
    expect(appMcpTools({ models: [], tools: [READ_TOOL] }).map((t) => t.name)).toEqual(["whoami", "summarise_week"])
  })

  it("uses the declared name, description and input schema as written", () => {
    const custom = customTool(FUNCTION_TOOL)
    expect(custom.name).toBe("close_sprint")
    expect(custom.description).toBe("Close the sprint and archive its tasks")
    expect(custom.inputSchema.properties["sprint"]).toEqual({ type: "string", description: "the sprint's name" })
    expect(custom.inputSchema.required).toEqual(["sprint"])
    expect(custom.inputSchema.additionalProperties).toBe(false)
    expect(custom.outputSchema).toBeUndefined()
  })

  it("annotates a read-only tool like the generated reads", () => {
    expect(customTool(READ_TOOL).annotations).toEqual({ title: "Summarise week", readOnlyHint: true, openWorldHint: false })
  })

  it("annotates a writing tool as destructive or not, and never idempotent", () => {
    expect(customTool(FUNCTION_TOOL).annotations).toEqual({ title: "Close sprint", destructiveHint: true, idempotentHint: false, openWorldHint: false })
    expect(customTool({ ...FUNCTION_TOOL, destructive: false, confirm: false }).annotations).toEqual({
      title: "Close sprint",
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    })
  })

  it("adds an optional confirm to a tool that confirms, worded as delete words it, and not otherwise", () => {
    const confirming = customTool(FUNCTION_TOOL).inputSchema
    expect(confirming.properties["confirm"]).toEqual({ type: "boolean", description: "true to confirm: deleting cannot be undone. Leave it out and a client that can ask the person will ask them" })
    expect(confirming.required).toEqual(["sprint"])
    expect(customTool({ ...FUNCTION_TOOL, confirm: false }).inputSchema.properties["confirm"]).toBeUndefined()
  })

  it("does not change the tool it was given", () => {
    const before = JSON.stringify(FUNCTION_TOOL)
    customTool(FUNCTION_TOOL)
    expect(JSON.stringify(FUNCTION_TOOL)).toBe(before)
  })

  it("counts custom tools with the model tools", () => {
    expect(appMcpTools(withTools(FUNCTION_TOOL, READ_TOOL))).toHaveLength(appMcpTools(app(TASK)).length + 2)
  })
})

describe("bulk upsert", () => {
  const BULK_TASK: ManifestMcpModel = { ...TASK, upsert_key: "title", operations: ["read", "create", "update"], versions: false }
  const { upsert_key: _removed, ...WITHOUT_KEY } = BULK_TASK

  it("exports the record cap", () => {
    expect(BULK_MAX_RECORDS).toBe(50)
  })

  it("adds <prefix>_bulk after update for a model with an upsert key and both writes", () => {
    expect(appMcpTools(app(BULK_TASK)).map((t) => t.name)).toEqual([
      "whoami",
      "task_list",
      "task_get",
      "task_create",
      "task_update",
      "task_bulk",
    ])
  })

  it("leaves it out for a versioned model, whose records are written as drafts", () => {
    expect(appMcpTools(app({ ...BULK_TASK, versions: true })).map((t) => t.name)).not.toContain("task_bulk")
  })

  it("leaves it out without an upsert key, or without create or update", () => {
    expect(appMcpTools(app(WITHOUT_KEY)).map((t) => t.name)).not.toContain("task_bulk")
    expect(appMcpTools(app({ ...BULK_TASK, operations: ["read", "create"] })).map((t) => t.name)).not.toContain("task_bulk")
    expect(appMcpTools(app({ ...BULK_TASK, operations: ["read", "update"] })).map((t) => t.name)).not.toContain("task_bulk")
  })

  it("takes 1 to 50 records of the writable fields, the upsert key required", () => {
    const records = tool("task_bulk", [BULK_TASK]).inputSchema.properties["records"]
    expect(records?.type).toBe("array")
    expect(records?.minItems).toBe(1)
    expect(records?.maxItems).toBe(BULK_MAX_RECORDS)
    expect(Object.keys(records?.items?.properties ?? {})).toEqual(["title", "status", "points", "tags", "meta", "done", "score"])
    expect(records?.items?.required).toEqual(["title"])
    expect(records?.items?.additionalProperties).toBe(false)
    expect(tool("task_bulk", [BULK_TASK]).inputSchema.required).toEqual(["records"])
  })

  it("still takes the upsert key when it is not a writable field", () => {
    const keyed = tool("task_bulk", [{ ...BULK_TASK, upsert_key: "id" }]).inputSchema.properties["records"]?.items
    expect(keyed?.required).toEqual(["id"])
    expect(Object.keys(keyed?.properties ?? {})).toContain("id")
  })

  it("is idempotent and not destructive, and answers with a result per record", () => {
    const bulk = tool("task_bulk", [BULK_TASK])
    expect(bulk.title).toBe("Create or update Task records in bulk")
    expect(bulk.annotations).toEqual({ title: "Create or update Task records in bulk", idempotentHint: true, destructiveHint: false, openWorldHint: false })
    const results = bulk.outputSchema?.properties["results"]
    expect(bulk.outputSchema?.required).toEqual(["results"])
    expect(results?.type).toBe("array")
    expect(Object.keys(results?.items?.properties ?? {})).toEqual(["key", "outcome", "record"])
    expect(results?.items?.properties?.["outcome"]?.enum).toEqual(["created", "updated"])
    expect(results?.items?.additionalProperties).toBeUndefined()
    const keyed = { ...BULK_TASK, fields: [field("title", { enum: ["a", "b"] })] }
    const result = tool("task_bulk", [keyed]).outputSchema?.properties["results"]?.items
    expect(result?.properties?.["key"]).toEqual({ type: "string" })
  })

  it("names the key and the cap in its description", () => {
    const description = tool("task_bulk", [BULK_TASK]).description
    expect(description).toContain("1 to 50 Task records")
    expect(description).toContain("title")
    expect(description).toContain(BULK_TASK.description)
  })
})

describe("golden tool list", () => {
  const read = (name: string): unknown => JSON.parse(readFileSync(join(fixtures, name), "utf8"))

  it("matches the committed golden file the server compares against", () => {
    const manifest = read("mcp-app-tools-manifest.json")
    expect(isMcpAppMap(manifest)).toBe(true)
    if (!isWholeApp(manifest)) throw new Error("the fixture is not a whole app manifest")
    expect(appMcpTools(manifest)).toEqual(read("mcp-app-tools-golden.json"))
  })
})

describe("children on create and update", () => {
  const FIELD: ManifestMcpModel = {
    model: "InterfaceField",
    schema: "public",
    table: "interface_field",
    description: "One field of an interface",
    tool_prefix: "interface_field",
    operations: ["read", "create", "update", "delete"],
    key: ["id"],
    fields: [
      field("id", { type: "uuid", writable: false }),
      field("interface_id", { type: "uuid", required: true }),
      field("name", { required: true }),
      field("type", { enum: ["text", "number"] }),
    ],
    confirm_delete: true,
    versions: false,
  }
  const FIELDS_RELATION: ManifestMcpChild = {
    field: "fields",
    table: "interface_field",
    schema: "public",
    foreign_key: ["interface_id"],
    references: ["id"],
    ops: ["create", "update", "delete"],
    max: 20,
  }
  const INTERFACE: ManifestMcpModel = {
    model: "Interface",
    schema: "public",
    table: "interface",
    description: "A data interface",
    tool_prefix: "interface",
    operations: ["read", "create", "update"],
    key: ["id"],
    fields: [field("id", { type: "uuid", writable: false }), field("name", { required: true })],
    confirm_delete: true,
    versions: false,
    children: [FIELDS_RELATION],
  }
  const tools = (...models: ManifestMcpModel[]) => (name: string) => tool(name, models)
  const withChild = (patch: Partial<ManifestMcpChild>, parent: Partial<ManifestMcpModel> = {}): ManifestMcpModel => ({
    ...INTERFACE,
    ...parent,
    children: [{ ...FIELDS_RELATION, ...patch }],
  })
  const argumentsOf = (name: string, ...models: ManifestMcpModel[]) => tools(...models)(name).inputSchema.properties

  it("gives create a list of children without the foreign key, at most max, described", () => {
    const list = argumentsOf("interface_create", INTERFACE, FIELD)["fields"]
    expect(list?.type).toBe("array")
    expect(list?.maxItems).toBe(20)
    expect(list?.description).toBe(
      "InterfaceField records to create together with this record, at most 20. All or nothing with the record. The link to the parent (interface_id) is filled in for you, so do not send it.",
    )
    expect(Object.keys(list?.items?.properties ?? {})).toEqual(["name", "type"])
    expect(list?.items?.required).toEqual(["name"])
    expect(list?.items?.additionalProperties).toBe(false)
    expect(tool("interface_create", [INTERFACE, FIELD]).inputSchema.required).toEqual(["name"])
  })

  it("gives update explicit create, update and delete lists", () => {
    const changes = argumentsOf("interface_update", INTERFACE, FIELD)["fields"]
    expect(changes?.type).toBe("object")
    expect(changes?.description).toBe(
      "Changes to the InterfaceField records of this record, in one transaction with the rest of this call and at most 20 in all. " +
        "A record you do not list is left as it is: nothing is deleted by leaving it out. A key must belong to this record. " +
        "The link to the parent (interface_id) is filled in for you, so do not send it.",
    )
    expect(Object.keys(changes?.properties ?? {})).toEqual(["create", "update", "delete"])
    expect(changes?.properties?.["create"]?.description).toBe("records to create under this one")
    expect(changes?.properties?.["update"]?.description).toBe("records to change: each with its key and the fields to change")
    expect(changes?.properties?.["delete"]?.description).toBe("records to delete: each with its key only")
    expect(changes?.properties?.["update"]?.maxItems).toBe(20)
    expect(Object.keys(changes?.properties?.["update"]?.items?.properties ?? {})).toEqual(["id", "name", "type"])
    expect(changes?.properties?.["update"]?.items?.required).toEqual(["id"])
    expect(Object.keys(changes?.properties?.["delete"]?.items?.properties ?? {})).toEqual(["id"])
    expect(changes?.properties?.["delete"]?.items?.required).toEqual(["id"])
    expect(changes?.additionalProperties).toBe(false)
  })

  it("adds confirm to update only when a listed delete lands on a model that asks first", () => {
    expect(argumentsOf("interface_update", INTERFACE, FIELD)["confirm"]?.type).toBe("boolean")
    expect(argumentsOf("interface_update", INTERFACE, { ...FIELD, confirm_delete: false })["confirm"]).toBeUndefined()
    expect(argumentsOf("interface_update", withChild({ ops: ["create", "update"] }), FIELD)["confirm"]).toBeUndefined()
    expect(argumentsOf("interface_create", INTERFACE, FIELD)["confirm"]).toBeUndefined()
  })

  it("marks update destructive when it can delete children and not idempotent when it can create them", () => {
    expect(hintsOf("interface_update", [INTERFACE, FIELD])).toEqual({ idempotentHint: false, destructiveHint: true, openWorldHint: false })
    expect(hintsOf("interface_update", [withChild({ ops: ["update"] }), FIELD])).toEqual({ idempotentHint: true, destructiveHint: false, openWorldHint: false })
    expect(hintsOf("interface_create", [INTERFACE, FIELD])).toEqual({ destructiveHint: false, openWorldHint: false })
  })

  it("offers only the ops the child model exposes too", () => {
    const readOnlyChild = { ...FIELD, operations: ["read", "create"] as ManifestMcpModel["operations"] }
    const changes = argumentsOf("interface_update", INTERFACE, readOnlyChild)["fields"]
    expect(Object.keys(changes?.properties ?? {})).toEqual(["create"])
    expect(argumentsOf("interface_update", INTERFACE, readOnlyChild)["confirm"]).toBeUndefined()
    expect(argumentsOf("interface_create", INTERFACE, { ...FIELD, operations: ["read", "update"] })["fields"]).toBeUndefined()
  })

  it("leaves create without the argument when the relation lists no create", () => {
    expect(argumentsOf("interface_create", withChild({ ops: ["update", "delete"] }), FIELD)["fields"]).toBeUndefined()
    expect(argumentsOf("interface_update", withChild({ ops: ["update", "delete"] }), FIELD)["fields"]).toBeDefined()
  })

  it("caps max at 50 and defaults a missing one to 50", () => {
    expect(argumentsOf("interface_create", withChild({ max: 0 }), FIELD)["fields"]?.maxItems).toBe(50)
    expect(argumentsOf("interface_create", withChild({ max: 900 }), FIELD)["fields"]?.maxItems).toBe(50)
  })

  it.each([
    ["the child model is not in the manifest", [INTERFACE]],
    ["the child keeps drafts", [INTERFACE, { ...FIELD, drafts: true }]],
    ["the parent keeps drafts", [{ ...INTERFACE, drafts: true }, FIELD]],
    ["the relation shares a name with a parent field", [withChild({ field: "name" }), FIELD]],
    ["the relation is named confirm", [withChild({ field: "confirm" }), FIELD]],
    ["no listed op is exposed by the child", [withChild({ ops: ["delete"] }), { ...FIELD, operations: ["read"] }]],
  ] as Array<[string, ManifestMcpModel[]]>)("leaves the relation out when %s", (_why, models) => {
    const properties = argumentsOf("interface_update", ...models)
    expect(Object.keys(properties)).toEqual(["id", "name"])
    expect(Object.keys(argumentsOf("interface_create", ...models))).toEqual(["name"])
  })

  it("matches the child by table and schema, an empty schema being public", () => {
    expect(argumentsOf("interface_create", INTERFACE, { ...FIELD, schema: "" })["fields"]).toBeDefined()
    expect(argumentsOf("interface_create", INTERFACE, { ...FIELD, schema: "other" })["fields"]).toBeUndefined()
  })

  it("leaves a has-one child out, since the tools carry lists of children only", () => {
    expect(argumentsOf("interface_create", withChild({ kind: "hasOne", max: 1, ops: ["create", "update"] }), FIELD)["fields"]).toBeUndefined()
    expect(argumentsOf("interface_create", withChild({ kind: "hasMany" }), FIELD)["fields"]).toBeDefined()
  })

  it("changes nothing for a model with no children", () => {
    expect(argumentsOf("task_create", TASK)).toEqual(argumentsOf("task_create", { ...TASK, children: [] }))
    expect(hintsOf("task_update")).toEqual({ idempotentHint: true, destructiveHint: false, openWorldHint: false })
  })
})

describe("childRelations and modelMcpTools", () => {
  const CHILD: ManifestMcpModel = { ...TASK, model: "Step", table: "step", tool_prefix: "step", operations: ["read", "create", "update"], fields: [field("id", { type: "uuid", writable: false }), field("task_id", { type: "uuid" }), field("title")] }
  const PARENT: ManifestMcpModel = {
    ...TASK,
    operations: ["read", "create", "update"],
    children: [{ field: "steps", table: "step", schema: "public", foreign_key: ["task_id"], references: ["id"], ops: ["create", "update", "delete"], max: 7 }],
  }

  it("describes each relation the tools take, with the ops the child exposes and whether a delete asks first", () => {
    const [relation, ...rest] = childRelations(PARENT, [PARENT, CHILD])
    expect(rest).toEqual([])
    expect({ field: relation?.child.field, childModel: relation?.model.model, ops: relation?.ops, max: relation?.max, foreignKey: relation?.child.foreign_key }).toEqual({
      field: "steps",
      childModel: "Step",
      ops: ["create", "update"],
      max: 7,
      foreignKey: ["task_id"],
    })
    expect(relation !== undefined && confirmsChildDeletes(relation)).toBe(false)
    const [asking] = childRelations(PARENT, [PARENT, { ...CHILD, operations: ["read", "delete"] }])
    expect(asking !== undefined && confirmsChildDeletes(asking)).toBe(true)
  })

  it("describes none for a relation the tools leave out", () => {
    expect(childRelations(PARENT, [PARENT])).toEqual([])
    expect(childRelations({ ...PARENT, drafts: true }, [PARENT, CHILD])).toEqual([])
  })

  it("builds one model's tools against the whole manifest, so the children resolve", () => {
    const names = modelMcpTools(PARENT, [PARENT, CHILD]).map((t) => t.name)
    expect(names).toEqual(["task_list", "task_get", "task_create", "task_update"])
    expect(Object.keys(modelMcpTools(PARENT, [PARENT, CHILD]).find((t) => t.name === "task_create")?.inputSchema.properties ?? {})).toContain("steps")
    expect(Object.keys(modelMcpTools(PARENT, [PARENT]).find((t) => t.name === "task_create")?.inputSchema.properties ?? {})).not.toContain("steps")
  })
})
