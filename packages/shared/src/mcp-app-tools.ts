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
import { CHILD_OPERATIONS, MAX_CHILDREN, childKind } from "./manifest-maps.js"
import type { ChildOperation, ManifestMcpApp, ManifestMcpChild, ManifestMcpField, ManifestMcpModel, ManifestMcpTool } from "./manifest-maps.js"

// The guard and manifest types Studio needs, from this browser-safe entry: the package root also
// carries Node-only modules (path-inside.js imports node:path), which a Studio build cannot bundle.
export { CHILD_OPERATIONS, MAX_CHILDREN, isMcpChild, isMcpField, isMcpTool } from "./manifest-maps.js"
export type { ChildOperation, ManifestMcpApp, ManifestMcpChild, ManifestMcpField, ManifestMcpModel, ManifestMcpTool } from "./manifest-maps.js"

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
  format?: string
  /** The allowed values of an argument. A row in an output schema lists none. */
  enum?: Array<string | number | boolean>
  description?: string
  items?: ToolProperty
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  properties?: Record<string, ToolProperty>
  required?: string[]
  additionalProperties?: false
}

/** A tool's input or output schema: an object of named properties. An output's envelope states no `additionalProperties`. */
export interface ToolInputSchema {
  type: "object"
  properties: Record<string, ToolProperty>
  required?: string[]
  additionalProperties?: false
}

/** MCP tool annotations the app MCP sets, as the server states them. */
export interface ToolAnnotations {
  /** The tool's title again: clients differ on whether they read this or the top-level `title`. */
  title: string
  readOnlyHint?: true
  idempotentHint?: boolean
  destructiveHint?: boolean
  openWorldHint: false
}

/** One tool of the app MCP, as `tools/list` would describe it. */
export interface AppMcpTool {
  name: string
  /** What a person sees for the tool: the connectors directory requires one. */
  title: string
  description: string
  annotations: ToolAnnotations
  inputSchema: ToolInputSchema
  /** Declared for `_get` and `_list`, which answer with structured content as well as text. */
  outputSchema?: ToolInputSchema
}

/** The operators a list filter may use, as the server allows them. */
const FILTER_OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "cs", "cd"]

/** The most records one `_list` call returns. */
const MAX_LIST_LIMIT = 100

/** The most records one `_bulk` call takes. */
export const BULK_MAX_RECORDS = 50

const INTEGER_TYPES = new Set(["smallint", "integer", "bigint", "int2", "int4", "int8", "serial", "bigserial"])
const NUMBER_TYPES = new Set(["numeric", "decimal", "real", "float4", "float8", "double precision", "money"])
const BOOLEAN_TYPES = new Set(["boolean", "bool"])
const ANY_JSON_TYPES = new Set(["json", "jsonb"])

/** The JSON Schema type of a Postgres type name; `undefined` for a value that has no plain JSON form. */
function jsonTypeOf(pgType: string): string | undefined {
  const name = pgType.trim().toLowerCase()
  if (name.endsWith("[]") || name.startsWith("_")) return "array"
  if (INTEGER_TYPES.has(name)) return "integer"
  if (NUMBER_TYPES.has(name)) return "number"
  if (BOOLEAN_TYPES.has(name)) return "boolean"
  if (ANY_JSON_TYPES.has(name)) return undefined
  return "string"
}

/** One field's value: its type, its allowed values and the developer's description. */
function propertyOfField(field: ManifestMcpField): ToolProperty {
  const type = jsonTypeOf(field.type)
  return {
    ...(type !== undefined && { type }),
    ...(field.enum !== null && field.enum.length > 0 && { enum: field.enum }),
    ...(field.description !== null && field.description !== "" && { description: field.description }),
  }
}

function schemaOf(properties: Record<string, ToolProperty>, required: string[] = []): ToolInputSchema {
  return { type: "object", properties, ...(required.length > 0 && { required }), additionalProperties: false }
}

const propertiesOf = (fields: readonly ManifestMcpField[]): Record<string, ToolProperty> =>
  Object.fromEntries(fields.map((field) => [field.name, propertyOfField(field)]))

const KEY_DESCRIPTION = "the record's key"

/** What a tool name starts with: the model's prefix, else its table name. */
const prefixOf = (model: ManifestMcpModel): string => (model.tool_prefix !== "" ? model.tool_prefix : model.table)

/** The key properties, each typed from its field and described as the key unless the field says more. */
function keyProperties(model: ManifestMcpModel): Record<string, ToolProperty> {
  return Object.fromEntries(
    model.key.map((name) => {
      const field = model.fields.find((candidate) => candidate.name === name)
      if (field === undefined) return [name, { type: "string", description: KEY_DESCRIPTION }]
      const property = propertyOfField(field)
      return [name, { ...property, description: property.description ?? KEY_DESCRIPTION }]
    }),
  )
}

/** How a filter condition is written and which operators there are, said once on the filter object. */
const FILTER_DESCRIPTION =
  "Each property filters that field, written <operator>.<value>, for example eq.value or in.(a,b). " +
  `Operators: ${FILTER_OPERATORS.join(", ")}. Filters are combined with AND`

/** One field of the filter. It says only what is the field's own, its description. */
function filterProperty(field: ManifestMcpField): ToolProperty {
  const own = field.description ?? ""
  return { type: "string", ...(own !== "" && { description: own }) }
}

/** The most bytes of values a description is given. */
const MAX_KNOWN_VALUES_BYTES = 200

/** The description with the values known now, unless it says them all already or the list is long. */
function describeValues(description: string, values: ReadonlyArray<string | number | boolean>): string {
  const names = values.map(String)
  const list = names.join(", ")
  const said = names.every((name) => description.includes(name))
  if (said || new TextEncoder().encode(list).length > MAX_KNOWN_VALUES_BYTES) return description
  const lead = description === "" ? "" : `${description.replace(/\.$/, "")}. `
  return `${lead}Known values: ${list}`
}

/**
 * One field of a row. Its value can be null, and no allowed values are listed: a client keeps the
 * schema, and a value added since must not fail an answer.
 */
function rowProperty(field: ManifestMcpField): ToolProperty {
  const { type, enum: values, description: own = "", ...rest } = propertyOfField(field)
  const description = describeValues(own, values ?? [])
  return {
    ...rest,
    ...(type !== undefined && { type: typeof type === "string" ? [type, "null"] : type }),
    ...(description !== "" && { description }),
  }
}

/** One record as a read returns it: every exposed field, open to a column added since the schema was read. */
function rowSchema(model: ManifestMcpModel): ToolProperty {
  return { type: "object", properties: Object.fromEntries(model.fields.map((field) => [field.name, rowProperty(field)])) }
}

/** An output envelope: named properties and the required ones, with no `additionalProperties`. */
const outputOf = (properties: Record<string, ToolProperty>, required: string[]): ToolInputSchema => ({ type: "object", required, properties })

type ToolHints = Omit<ToolAnnotations, "title">

const READ_HINTS: ToolHints = { readOnlyHint: true, openWorldHint: false }

/** A title stated once and set in both places a client may read it: the tool's own `title` and `annotations.title`. */
const titled = (title: string, hints: ToolHints): Pick<AppMcpTool, "title" | "annotations"> => ({ title, annotations: { title, ...hints } })

/** A word with its article: "a task", or "an invoice" before a vowel. */
export const withArticle = (word: string): string => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`

/** The model as one record in a sentence: "a Task record", "an Invoice record". */
const aRecord = (model: ManifestMcpModel): string => `${withArticle(model.model)} record`

/** A title for a custom tool, from its name: `summarise_week` is "Summarise week". A name of separators alone is its own title. */
export function titleOfToolName(name: string): string {
  const spaced = name.replace(/[_-]+/g, " ").trim()
  return spaced === "" ? name : spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function listTool(model: ManifestMcpModel): AppMcpTool {
  const properties: Record<string, ToolProperty> = {
    filter: {
      type: "object",
      properties: Object.fromEntries(model.fields.map((field) => [field.name, filterProperty(field)])),
      additionalProperties: false,
      description: FILTER_DESCRIPTION,
    },
    order: { type: "string", description: "a field name with an optional .asc or .desc" },
    limit: { type: "integer", minimum: 1, maximum: MAX_LIST_LIMIT, description: "records to return, 1 to 100. Default 20" },
    offset: { type: "integer", minimum: 0, description: "records to skip, for paging" },
    cursor: {
      type: "string",
      description: `nextCursor from the previous answer, to get the records after it. Not with offset. Valid for ${CURSOR_LIFETIME}, with the same filter and order`,
    },
  }
  const output: Record<string, ToolProperty> = {
    records: { type: "array", items: rowSchema(model) },
    count: { type: "integer", description: "records matching the filter, ignoring limit and offset" },
    nextCursor: {
      type: ["string", "null"],
      description: "pass as cursor for the next page, null when there is no more or the list cannot be continued with a cursor. Absent when the call used offset",
    },
    order: { type: "string", description: "the order used, given when the call named none" },
    truncated: { type: "boolean", description: "true when records were left off to fit the size cap" },
    note: { type: "string", description: "present when the answer was cut or cannot be continued with a cursor" },
  }
  return {
    name: `${prefixOf(model)}_list`,
    ...titled(`List ${model.model} records`, READ_HINTS),
    description: `List ${model.model} records you can see, filtered, ordered and paged (limit 1 to 100). ${model.description}`,
    inputSchema: schemaOf(properties),
    outputSchema: outputOf(output, ["records"]),
  }
}

function getTool(model: ManifestMcpModel): AppMcpTool {
  return {
    name: `${prefixOf(model)}_get`,
    ...titled(`Get ${aRecord(model)}`, READ_HINTS),
    description: `Get one ${model.model} record by its key. ${model.description}`,
    inputSchema: schemaOf(keyProperties(model), model.key),
    outputSchema: outputOf({ record: rowSchema(model) }, ["record"]),
  }
}

/** A declared relation whose child model the manifest also exposes: one a create or update tool takes children for. */
export interface NestedRelation {
  child: ManifestMcpChild
  model: ManifestMcpModel
  /** The declared ops the child model exposes too, in create, update, delete order. */
  ops: ChildOperation[]
  /** Most children in one call: the declared one, capped at {@link MAX_CHILDREN}. */
  max: number
}

const schemaName = (name: string): string => (name === "" ? "public" : name)

/** The declared ops the child model exposes. An update or delete needs the child's key to name the record. */
function effectiveOps(child: ManifestMcpChild, model: ManifestMcpModel): ChildOperation[] {
  return CHILD_OPERATIONS.filter(
    (op) => child.ops.includes(op) && model.operations.includes(op) && (op === "create" || model.key.length > 0),
  )
}

/**
 * The relation, or `undefined` when the tools leave it out: its name is empty, `confirm`, or a field of
 * the parent; its child is not in the manifest or keeps drafts; or no declared op is left.
 */
function resolveChild(parent: ManifestMcpModel, child: ManifestMcpChild, all: readonly ManifestMcpModel[]): NestedRelation | undefined {
  const clash = child.field === "" || child.field === "confirm" || parent.fields.some((field) => field.name === child.field)
  if (clash) return undefined
  const model = all.find(
    (candidate) => candidate.table === child.table && schemaName(candidate.schema) === schemaName(child.schema) && candidate.drafts !== true,
  )
  if (model === undefined) return undefined
  const ops = effectiveOps(child, model)
  const max = child.max <= 0 || child.max > MAX_CHILDREN ? MAX_CHILDREN : child.max
  return ops.length > 0 ? { child, model, ops, max } : undefined
}

/** The relations a model's create and update tools take children for. A model that keeps drafts takes none. */
function nestedRelations(model: ManifestMcpModel, all: readonly ManifestMcpModel[]): NestedRelation[] {
  if (model.drafts === true) return []
  return (model.children ?? []).filter((child) => childKind(child) === "hasMany").flatMap((child) => resolveChild(model, child, all) ?? [])
}

/** The parent tools that carry children. */
type NestedTool = "create" | "update"

/** A create takes only relations that create; an update takes whichever ops the relation lists. */
const TAKEN_BY: Record<NestedTool, (relation: NestedRelation) => boolean> = {
  create: (relation) => relation.ops.includes("create"),
  update: () => true,
}

/** The writable fields of the child, minus the foreign key the server fills from the parent. */
const childWritable = (relation: NestedRelation, fields: readonly ManifestMcpField[]): ManifestMcpField[] =>
  fields.filter((field) => field.writable && !relation.child.foreign_key.includes(field.name))

function childItem(properties: Record<string, ToolProperty>, required: string[]): ToolProperty {
  return { type: "object", properties, ...(required.length > 0 && { required }), additionalProperties: false }
}

const childList = (relation: NestedRelation, items: ToolProperty, description: string): ToolProperty => ({
  type: "array",
  items,
  maxItems: relation.max,
  description,
})

const parentLink = (relation: NestedRelation): string =>
  `The link to the parent (${relation.child.foreign_key.join(", ")}) is filled in for you, so do not send it.`

function childCreateItem(relation: NestedRelation): ToolProperty {
  const fields = childWritable(relation, relation.model.fields)
  return childItem(propertiesOf(fields), fields.filter((field) => field.required).map((field) => field.name))
}

function childUpdateItem(relation: NestedRelation): ToolProperty {
  const fields = childWritable(relation, relation.model.fields).filter((field) => !relation.model.key.includes(field.name))
  return childItem({ ...keyProperties(relation.model), ...propertiesOf(fields) }, relation.model.key)
}

const childDeleteItem = (relation: NestedRelation): ToolProperty => childItem(keyProperties(relation.model), relation.model.key)

/** The argument a create takes for a relation: the children to create with the record. */
function createArgument(relation: NestedRelation): ToolProperty {
  return childList(
    relation,
    childCreateItem(relation),
    `${relation.model.model} records to create together with this record, at most ${relation.max}. All or nothing with the record. ${parentLink(relation)}`,
  )
}

/** The argument an update takes for a relation: explicit create, update and delete lists. */
function updateArgument(relation: NestedRelation): ToolProperty {
  const properties: Record<string, ToolProperty> = {
    ...(relation.ops.includes("create") && { create: childList(relation, childCreateItem(relation), "records to create under this one") }),
    ...(relation.ops.includes("update") && {
      update: childList(relation, childUpdateItem(relation), "records to change: each with its key and the fields to change"),
    }),
    ...(relation.ops.includes("delete") && { delete: childList(relation, childDeleteItem(relation), "records to delete: each with its key only") }),
  }
  return {
    ...schemaOf(properties),
    description:
      `Changes to the ${relation.model.model} records of this record, in one transaction with the rest of this call and at most ${relation.max} in all. ` +
      `A record you do not list is left as it is: nothing is deleted by leaving it out. A key must belong to this record. ${parentLink(relation)}`,
  }
}

/** The relations the tools of `model` take children for: the declared ones the server keeps, with the ops it offers. */
export function childRelations(model: ManifestMcpModel, all: readonly ManifestMcpModel[]): NestedRelation[] {
  return nestedRelations(model, all)
}

/** True when a delete of these children asks the person first, because the child model confirms deletes. */
export const confirmsChildDeletes = (relation: NestedRelation): boolean => relation.ops.includes("delete") && relation.model.confirm_delete

const NESTED_ARGUMENT: Record<NestedTool, (relation: NestedRelation) => ToolProperty> = { create: createArgument, update: updateArgument }

/** The children arguments of a create or update tool, one per relation it takes. */
function nestedArguments(relations: readonly NestedRelation[], tool: NestedTool): Record<string, ToolProperty> {
  return Object.fromEntries(relations.filter(TAKEN_BY[tool]).map((relation) => [relation.child.field, NESTED_ARGUMENT[tool](relation)]))
}

/** True when an update can delete records of a child model that asks first, so it takes `confirm`. */
const nestedConfirms = (relations: readonly NestedRelation[]): boolean =>
  relations.some(confirmsChildDeletes)

function createTool(model: ManifestMcpModel, relations: readonly NestedRelation[]): AppMcpTool {
  const writable = model.fields.filter((field) => field.writable)
  return {
    name: `${prefixOf(model)}_create`,
    ...titled(`Create ${aRecord(model)}`, { destructiveHint: false, openWorldHint: false }),
    description: `Create ${aRecord(model)}. ${model.description}`,
    inputSchema: schemaOf({ ...propertiesOf(writable), ...nestedArguments(relations, "create") }, writable.filter((field) => field.required).map((field) => field.name)),
  }
}

/** The fields an update may set: the writable ones, minus the key columns that address the record. */
function updatableFields(model: ManifestMcpModel): ManifestMcpField[] {
  return model.fields.filter((field) => field.writable && !model.key.includes(field.name))
}

function updateTool(model: ManifestMcpModel, relations: readonly NestedRelation[]): AppMcpTool {
  const deletes = relations.some((relation) => relation.ops.includes("delete"))
  const creates = relations.some((relation) => relation.ops.includes("create"))
  const confirm = nestedConfirms(relations) ? { confirm: CONFIRM_PROPERTY } : {}
  return {
    name: `${prefixOf(model)}_update`,
    ...titled(`Update ${aRecord(model)}`, { idempotentHint: !creates, destructiveHint: deletes, openWorldHint: false }),
    description: `Change fields of one ${model.model} record by its key. Give the key and at least one field. ${model.description}`,
    inputSchema: schemaOf(
      { ...keyProperties(model), ...propertiesOf(updatableFields(model)), ...nestedArguments(relations, "update"), ...confirm },
      model.key,
    ),
  }
}

/** The optional `confirm` of a tool that asks first, worded as the server words it: a client that can ask the person is asked instead. */
const CONFIRM_PROPERTY: ToolProperty = {
  type: "boolean",
  description: "true to confirm: deleting cannot be undone. Leave it out and a client that can ask the person will ask them",
}

function deleteTool(model: ManifestMcpModel): AppMcpTool {
  const confirm = CONFIRM_PROPERTY
  return {
    name: `${prefixOf(model)}_delete`,
    ...titled(`Delete ${aRecord(model)}`, { destructiveHint: true, openWorldHint: false }),
    description: `Delete one ${model.model} record by its key. This cannot be undone. ${model.description}`,
    inputSchema: model.confirm_delete
      ? schemaOf({ ...keyProperties(model), confirm }, model.key)
      : schemaOf(keyProperties(model), model.key),
  }
}

/** The model's upsert key as a field: the declared one, else the key as a string, so the call can still name it. */
function upsertKeyProperty(model: ManifestMcpModel, key: string): ToolProperty {
  const field = model.fields.find((candidate) => candidate.name === key)
  return field === undefined ? { type: "string" } : propertyOfField(field)
}

/** The upsert key as a bulk result states it: with no allowed values, as in a row. */
function resultKeyProperty(model: ManifestMcpModel, key: string): ToolProperty {
  const { enum: _values, ...property } = upsertKeyProperty(model, key)
  return property
}

/** One record of a bulk call: the writable fields, plus the upsert key where it is not one, which is required. */
function bulkRecordSchema(model: ManifestMcpModel, key: string): ToolProperty {
  const properties = propertiesOf(model.fields.filter((field) => field.writable))
  return {
    type: "object",
    properties: { ...properties, [key]: properties[key] ?? upsertKeyProperty(model, key) },
    required: [key],
    additionalProperties: false,
  }
}

/** `<prefix>_bulk`: create or update 1 to 50 records by the model's upsert key, in one transaction. */
function bulkTool(model: ManifestMcpModel, key: string): AppMcpTool {
  const result: ToolProperty = {
    type: "object",
    properties: {
      key: resultKeyProperty(model, key),
      outcome: { type: "string", enum: ["created", "updated"] },
      record: rowSchema(model),
    },
    required: ["key", "outcome", "record"],
  }
  return {
    name: `${prefixOf(model)}_bulk`,
    ...titled(`Create or update ${model.model} records in bulk`, { idempotentHint: true, destructiveHint: false, openWorldHint: false }),
    description:
      `Create or update 1 to ${BULK_MAX_RECORDS} ${model.model} records in one transaction, matched by ${key}. ` +
      `All succeed or none do. ${model.description}`,
    inputSchema: schemaOf(
      {
        records: {
          type: "array",
          minItems: 1,
          maxItems: BULK_MAX_RECORDS,
          items: bulkRecordSchema(model, key),
          description: `the records to create or update, each with its ${key}`,
        },
      },
      ["records"],
    ),
    outputSchema: outputOf({ results: { type: "array", items: result } }, ["results"]),
  }
}

/** One custom tool, as `tools/list` describes it: the manifest's input as written, with `confirm` added when it asks first. */
export function customTool(tool: ManifestMcpTool): AppMcpTool {
  const input = tool.input
  return {
    name: tool.name,
    ...titled(
      titleOfToolName(tool.name),
      tool.read_only ? READ_HINTS : { destructiveHint: tool.destructive, idempotentHint: false, openWorldHint: false },
    ),
    description: tool.description,
    inputSchema: {
      type: "object",
      properties: { ...input.properties, ...(tool.confirm && { confirm: CONFIRM_PROPERTY }) },
      required: [...input.required],
      additionalProperties: false,
    },
  }
}

function publishTool(model: ManifestMcpModel): AppMcpTool {
  const locales: ToolProperty = { type: "array", items: { type: "string" }, description: "the locales to publish. Default all" }
  return {
    name: `${prefixOf(model)}_publish`,
    ...titled(`Publish ${aRecord(model)}`, { destructiveHint: false, openWorldHint: false }),
    description: `Publish ${aRecord(model)}, making its latest draft live. ${model.description}`,
    inputSchema: schemaOf({ ...keyProperties(model), locales }, model.key),
  }
}

const WHOAMI: AppMcpTool = {
  name: "whoami",
  ...titled("Who am I", READ_HINTS),
  description: "Who is signed in: the user's id and email, and what this connection may do. Call it to know whose data you are working with.",
  inputSchema: schemaOf({}),
}

/**
 * The tools of a model, read before write, for the operations it exposes. `publish` needs a versioned model.
 * `all` is every model of the manifest, which a relation's child is found in. A caller that already
 * holds the model's {@link childRelations} passes them as `relations` so they are not worked out twice.
 */
export function modelMcpTools(
  model: ManifestMcpModel,
  all: readonly ManifestMcpModel[],
  relations: readonly NestedRelation[] = nestedRelations(model, all),
): AppMcpTool[] {
  const has = (operation: ManifestMcpModel["operations"][number]): boolean => model.operations.includes(operation)
  return [
    ...(has("read") ? [listTool(model), getTool(model)] : []),
    ...(has("create") ? [createTool(model, relations)] : []),
    ...(has("update") ? [updateTool(model, relations)] : []),
    ...(model.upsert_key !== undefined && !model.versions && has("create") && has("update") ? [bulkTool(model, model.upsert_key)] : []),
    ...(has("delete") ? [deleteTool(model)] : []),
    ...(has("publish") && model.versions ? [publishTool(model)] : []),
  ]
}

/** Every tool the app MCP would serve for `app`: `whoami` first, then each model's, then the custom tools, in schema order. */
export function appMcpTools(app: Pick<ManifestMcpApp, "models" | "tools">): AppMcpTool[] {
  return [WHOAMI, ...app.models.flatMap((model) => modelMcpTools(model, app.models)), ...(app.tools ?? []).map(customTool)]
}
