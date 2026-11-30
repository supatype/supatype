/**
 * The tools the app MCP serves for an `mcp_app` manifest entry (app MCP plan 3.3): one set per
 * exposed model, each input schema typed from the model's exposed fields, and `whoami`.
 *
 * Browser-safe (types only, no Node imports), so Studio's model MCP docs tab imports it too, from
 * `@supatype/shared/mcp-app-tools`.
 *
 * `push` counts these to say how many tools the server will hold, and the developer MCP's
 * `preview_app_mcp` returns them from the local schema, so a coding agent can check what the app's
 * users' agents will see before anything is pushed. The server builds its own list from the same
 * manifest entry; this one is the CLI's statement of it.
 */
import type { ManifestMcpApp, ManifestMcpField, ManifestMcpModel } from "./manifest-maps.js"

/** `push` warns when the project's tool count passes this (plan decision A4). */
export const APP_MCP_TOOL_WARNING_THRESHOLD = 40

/**
 * The largest answer, in bytes of JSON, any app MCP tool returns (contract 8.2). A phase 2 server
 * constant; `_list` drops whole records from the end to fit, any other tool answers with an error.
 */
export const APP_MCP_MAX_OUTPUT_BYTES = 131072

/** How long a `_list` cursor lasts, in the words the tool descriptions use (contract 8.3: 900 seconds). */
const CURSOR_LIFETIME = "15 minutes"

/** One property of a tool's input or output schema: the JSON Schema the app MCP states for a field. */
export interface ToolProperty {
  type?: string | string[]
  enum?: string[]
  description?: string
  items?: ToolProperty
  minimum?: number
  maximum?: number
  properties?: Record<string, ToolProperty>
  required?: string[]
  additionalProperties?: false
}

/** A tool's input or output schema: an object of named properties. */
export interface ToolInputSchema {
  type: "object"
  properties: Record<string, ToolProperty>
  required?: string[]
  additionalProperties: false
}

/** MCP tool annotations the app MCP sets; a tool with none says nothing about itself. */
export interface ToolAnnotations {
  readOnlyHint?: true
  idempotentHint?: true
  destructiveHint?: true
}

/** One tool of the app MCP, as `tools/list` would describe it. */
export interface AppMcpTool {
  name: string
  description: string
  annotations: ToolAnnotations
  inputSchema: ToolInputSchema
  /** Declared for `_get` and `_list`, which answer with structured content as well as text. */
  outputSchema?: ToolInputSchema
}

const INTEGER_TYPES = new Set(["int2", "int4", "int8", "smallint", "integer", "bigint", "serial", "bigserial"])
const NUMBER_TYPES = new Set(["float4", "float8", "real", "numeric", "decimal", "money"])
const BOOLEAN_TYPES = new Set(["bool", "boolean"])
const ANY_JSON_TYPES = new Set(["json", "jsonb"])

/** The JSON Schema for a Postgres type name: a scalar, an array of one, any JSON, else a string. */
function propertyOfType(pgType: string): ToolProperty {
  if (pgType.endsWith("[]")) return { type: "array", items: propertyOfType(pgType.slice(0, -2)) }
  if (INTEGER_TYPES.has(pgType)) return { type: "integer" }
  if (NUMBER_TYPES.has(pgType)) return { type: "number" }
  if (BOOLEAN_TYPES.has(pgType)) return { type: "boolean" }
  if (ANY_JSON_TYPES.has(pgType)) return {}
  return { type: "string" }
}

function propertyOfField(field: ManifestMcpField): ToolProperty {
  return {
    ...propertyOfType(field.type),
    ...(field.enum !== null && { enum: field.enum }),
    ...(field.description !== null && { description: field.description }),
  }
}

function schemaOf(properties: Record<string, ToolProperty>, required: string[] = []): ToolInputSchema {
  return { type: "object", properties, ...(required.length > 0 && { required }), additionalProperties: false }
}

const propertiesOf = (fields: readonly ManifestMcpField[]): Record<string, ToolProperty> =>
  Object.fromEntries(fields.map((field) => [field.name, propertyOfField(field)]))

/** The key properties, each typed from its field; a key the fields do not hold is a string. */
function keyProperties(model: ManifestMcpModel): Record<string, ToolProperty> {
  return Object.fromEntries(
    model.key.map((name) => {
      const field = model.fields.find((candidate) => candidate.name === name)
      return [name, field === undefined ? { type: "string" } : propertyOfType(field.type)]
    }),
  )
}

const FILTER_HINT = "Written <operator>.<value>, such as eq.open."

/** A filter property: the field's own description, then how to write a condition. */
function filterProperty(field: ManifestMcpField): ToolProperty {
  const own = field.description === null ? "" : `${field.description}. `
  return { type: "string", description: `${own}${FILTER_HINT}` }
}

/** One row as a read returns it: a property per readable field, built as a write input is. */
function rowSchema(model: ManifestMcpModel): ToolProperty {
  return { type: "object", properties: propertiesOf(model.fields.filter((field) => field.readable)) }
}

const CAP_NOTE = `An answer is capped at ${APP_MCP_MAX_OUTPUT_BYTES} bytes.`

function listTool(model: ManifestMcpModel): AppMcpTool {
  const readable = model.fields.filter((field) => field.readable)
  const filter: ToolProperty = {
    type: "object",
    description: "A column to its condition, written <operator>.<value>, such as eq.open. Operators: eq, neq, gt, gte, lt, lte, like, ilike, is, in, cs, cd.",
    properties: Object.fromEntries(readable.map((field) => [field.name, filterProperty(field)])),
    additionalProperties: false,
  }
  const properties: Record<string, ToolProperty> = {
    filter,
    order: { type: "string", description: "A field name with an optional .asc or .desc. With none, the key ascending is used." },
    limit: { type: "integer", minimum: 1, maximum: 100 },
    offset: { type: "integer", minimum: 0, description: "Skip this many records. For a large model, page with cursor instead." },
    cursor: {
      type: "string",
      description: `The nextCursor of a previous answer, to get the page after it. Prefer it to offset for large models, and send it with the same filter and order, not with offset. It lasts ${CURSOR_LIFETIME} and works only for the signed-in user and client it was issued to.`,
    },
  }
  const output: Record<string, ToolProperty> = {
    records: { type: "array", items: rowSchema(model) },
    count: { type: "integer" },
    nextCursor: { type: ["string", "null"], description: "Pass as cursor for the next page. Null when there are no more records. Absent when offset was used." },
    order: { type: "string", description: "The order used, such as id.asc, when none was asked for." },
    truncated: { type: "boolean", description: "True when records were dropped from the end to fit the output cap." },
    note: { type: "string" },
  }
  return {
    name: `${model.tool_prefix}_list`,
    description: `List ${model.model} records. ${model.description} ${CAP_NOTE} If it is cut, truncated is true: lower limit, narrow the filter, or page with nextCursor.`,
    annotations: { readOnlyHint: true },
    inputSchema: schemaOf(properties),
    outputSchema: schemaOf(output, ["records", "nextCursor"]),
  }
}

function getTool(model: ManifestMcpModel): AppMcpTool {
  return {
    name: `${model.tool_prefix}_get`,
    description: `Get one ${model.model} by its key. ${model.description} ${CAP_NOTE}`,
    annotations: { readOnlyHint: true },
    inputSchema: schemaOf(keyProperties(model), model.key),
    outputSchema: schemaOf({ record: rowSchema(model) }, ["record"]),
  }
}

function createTool(model: ManifestMcpModel): AppMcpTool {
  const writable = model.fields.filter((field) => field.writable)
  return {
    name: `${model.tool_prefix}_create`,
    description: `Create a ${model.model}. ${model.description}`,
    annotations: {},
    inputSchema: schemaOf(propertiesOf(writable), writable.filter((field) => field.required).map((field) => field.name)),
  }
}

function updateTool(model: ManifestMcpModel): AppMcpTool {
  const writable = model.fields.filter((field) => field.writable)
  return {
    name: `${model.tool_prefix}_update`,
    description: `Update a ${model.model}: its key and at least one field to change. ${model.description}`,
    annotations: { idempotentHint: true },
    inputSchema: schemaOf({ ...keyProperties(model), ...propertiesOf(writable) }, model.key),
  }
}

function deleteTool(model: ManifestMcpModel): AppMcpTool {
  const confirm: ToolProperty = { type: "boolean", description: "Must be true: the user has agreed to delete this record" }
  return {
    name: `${model.tool_prefix}_delete`,
    description: `Delete a ${model.model} by its key. ${model.description}`,
    annotations: { destructiveHint: true },
    inputSchema: model.confirm_delete
      ? schemaOf({ ...keyProperties(model), confirm }, [...model.key, "confirm"])
      : schemaOf(keyProperties(model), model.key),
  }
}

function publishTool(model: ManifestMcpModel): AppMcpTool {
  const locales: ToolProperty = { type: "array", items: { type: "string" }, description: "The locales to publish. Left out, every locale." }
  return {
    name: `${model.tool_prefix}_publish`,
    description: `Publish the draft of a ${model.model}. ${model.description}`,
    annotations: {},
    inputSchema: schemaOf({ ...keyProperties(model), locales }, model.key),
  }
}

const WHOAMI: AppMcpTool = {
  name: "whoami",
  description: "The signed-in user's id and email, so you know whose data you are holding.",
  annotations: { readOnlyHint: true },
  inputSchema: schemaOf({}),
}

/** The tools of a model, read before write, for the operations it exposes. */
function toolsOfModel(model: ManifestMcpModel): AppMcpTool[] {
  const has = (operation: ManifestMcpModel["operations"][number]): boolean => model.operations.includes(operation)
  return [
    ...(has("read") ? [listTool(model), getTool(model)] : []),
    ...(has("create") ? [createTool(model)] : []),
    ...(has("update") ? [updateTool(model)] : []),
    ...(has("delete") ? [deleteTool(model)] : []),
    ...(has("publish") ? [publishTool(model)] : []),
  ]
}

/** Every tool the app MCP would serve for `app`: `whoami` first, then each model's, in schema order. */
export function appMcpTools(app: Pick<ManifestMcpApp, "models">): AppMcpTool[] {
  return [WHOAMI, ...app.models.flatMap(toolsOfModel)]
}
