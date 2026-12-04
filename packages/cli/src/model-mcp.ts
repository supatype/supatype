/**
 * The checks on a model's `mcp` declaration, and what it becomes in the schema AST.
 *
 * The app MCP hands a model's operations to the app's signed-in users' agents, so push refuses what
 * it could not honour, or would honour by accident, naming the model and saying why. The access
 * rules still decide what any call can do; these checks decide only that a declaration which cannot
 * work, or which hands an anonymous write to every agent, never reaches a manifest.
 */
import { columnFieldsOf } from "./engine-columns.js"
import { astModels, objectAt, primaryKeyColumn } from "./ast-read.js"
import { resolveTableName } from "./augmentation-generator.js"
import { assertChildrenAreCarried, CHILD_OPERATIONS } from "./model-mcp-children.js"
import type { McpChildOperationName, ModelMcpAst } from "./schema-ast-v2.js"

/** The operations a model can expose, in the order a tool list shows them. */
export const MCP_OPERATIONS = ["read", "create", "update", "delete", "publish"] as const
export type McpOperationName = (typeof MCP_OPERATIONS)[number]

/** One `mcp.children` entry as written: any part may be missing, and `ops` keeps the names as written. */
export interface ParsedMcpChild {
  ops?: string[]
  max?: number
  via?: string
}

/** What the extractor read of an `mcp` block, before it is checked: any part may be missing or unreadable. */
export interface ParsedModelMcp {
  description?: string
  /** The names as written, so one that is not an operation can be named. Absent when unreadable. */
  expose?: string[]
  toolPrefix?: string
  fields?: { only?: string[]; describe?: Record<string, string> }
  confirmDelete?: false
  upsertKey?: string
  /** The relations written through this model's tools, keyed by the `HasMany` field. */
  children?: Record<string, ParsedMcpChild>
  /** Settings that were written but could not be read, as `fields.only` or `confirmDelete`. */
  unreadable?: string[]
}

/** What the checks need of the model the block is on. */
export interface McpModelFacts {
  name: string
  access: Record<string, unknown>
  fields: Record<string, Record<string, unknown>>
  options: Record<string, unknown>
  hasVersions: boolean
}

const TOOL_PREFIX = /^[A-Za-z][A-Za-z0-9_]*$/

function isOperation(name: string): name is McpOperationName {
  return (MCP_OPERATIONS as readonly string[]).includes(name)
}

/** The access rule an operation is served by: publishing a version is an update. */
function ruleFor(operation: McpOperationName): "read" | "create" | "update" | "delete" {
  return operation === "publish" ? "update" : operation
}

function isPublicRule(rule: unknown): boolean {
  return objectAt(rule)?.["type"] === "public"
}

function assertSettingsAreReadable(model: string, parsed: ParsedModelMcp): void {
  const setting = parsed.unreadable?.[0]
  if (setting === undefined) return
  throw new Error(
    `Model "${model}": \`mcp.${setting}\` could not be read. Write it as a literal, as in the docs, so what the agent can see is exactly what you declared.`,
  )
}

function assertExposeIsReadable(model: string, parsed: ParsedModelMcp): McpOperationName[] {
  assertSettingsAreReadable(model, parsed)
  if (parsed.description === undefined || parsed.description.trim() === "") {
    throw new Error(`Model "${model}": \`mcp\` needs a \`description\`, one or two sentences for the agent, so no tool goes out undescribed.`)
  }
  const listed = parsed.expose
  if (listed === undefined) {
    throw new Error(`Model "${model}": \`mcp\` needs \`expose\`, a tuple of the operations to give tools, such as ["read", "create"].`)
  }
  if (listed.length === 0) {
    throw new Error(
      `Model "${model}": \`mcp.expose\` lists no operation, so it would have no tools. List at least one of ${MCP_OPERATIONS.join(", ")}.`,
    )
  }
  const unknown = listed.find((name) => !isOperation(name))
  if (unknown !== undefined) {
    throw new Error(`Model "${model}": \`mcp.expose\` names "${unknown}", which is not an operation (${MCP_OPERATIONS.join(", ")}).`)
  }
  return listed.filter(isOperation)
}

function assertFieldNamesExist(model: McpModelFacts, parsed: ParsedModelMcp): void {
  const known = new Set([...Object.keys(model.fields), ...Object.keys(columnFieldsOf({ fields: model.fields, options: model.options }))])
  const named: Array<[string, string[]]> = [
    ["only", parsed.fields?.only ?? []],
    ["describe", Object.keys(parsed.fields?.describe ?? {})],
  ]
  for (const [setting, names] of named) {
    const missing = names.find((name) => !known.has(name))
    if (missing !== undefined) {
      throw new Error(`Model "${model.name}": \`mcp.fields.${setting}\` names "${missing}", which is not a field of the model.`)
    }
  }
}

/** A tool that finds a record by its key needs the key among the fields the agent can see. */
function assertKeyIsExposed(model: McpModelFacts, parsed: ParsedModelMcp, expose: readonly McpOperationName[]): void {
  const only = parsed.fields?.only
  const key = primaryKeyColumn(model.fields)
  const needsKey = expose.find((operation) => operation !== "create")
  if (only === undefined || needsKey === undefined || only.includes(key)) return
  throw new Error(
    `Model "${model.name}": \`mcp.fields.only\` leaves out the key "${key}", which ${needsKey} needs to find a record. Add "${key}" to the list.`,
  )
}

function assertOperationIsServable(model: McpModelFacts, operation: McpOperationName): void {
  const rule = ruleFor(operation)
  if (operation === "publish" && !model.hasVersions) {
    throw new Error(`Model "${model.name}": exposes publish over MCP but has no \`versions\`, so there is nothing to publish.`)
  }
  const declared = model.access[rule]
  if (declared === undefined) {
    throw new Error(`Model "${model.name}": exposes ${operation} over MCP but has no ${rule} rule, so every call would be denied.`)
  }
  if ((operation === "create" || operation === "update") && isPublicRule(declared)) {
    throw new Error(
      `Model "${model.name}": exposes ${operation} over MCP while its ${rule} rule is Public. An anonymous write is a deliberate app choice; ` +
        `handing it to every agent is not something to do by accident. Give the rule an owner or a role, or drop ${operation} from \`mcp.expose\`.`,
    )
  }
}

/** True when the field is unique or the model's primary key, as the extractor wrote it. */
function isUniqueField(field: Record<string, unknown> | undefined): boolean {
  return field?.["unique"] === true || objectAt(field, "annotations", "db")?.["unique"] === true || field?.["primaryKey"] === true
}

/** The checks on `upsertKey`, in the order a person fixes them. */
function assertUpsertKeyIsServable(model: McpModelFacts, parsed: ParsedModelMcp, expose: readonly McpOperationName[]): void {
  const key = parsed.upsertKey
  if (key === undefined) return
  const field = model.fields[key]
  const known = new Set([...Object.keys(model.fields), ...Object.keys(columnFieldsOf({ fields: model.fields, options: model.options }))])
  if (!known.has(key)) throw new Error(`Model "${model.name}": upsertKey "${key}" is not a field`)
  if (!isUniqueField(field)) throw new Error(`Model "${model.name}": upsertKey "${key}" must be Unique<> or the primary key`)
  if (!expose.includes("create") || !expose.includes("update")) {
    throw new Error(`Model "${model.name}": upsertKey needs create and update in expose`)
  }
  if (model.hasVersions) {
    throw new Error(`Model "${model.name}": upsertKey cannot be used on a model with versions: its records are written as drafts`)
  }
  const only = parsed.fields?.only
  if (only !== undefined && !only.includes(key)) throw new Error(`Model "${model.name}": upsertKey "${key}" must be an exposed field`)
}

function hasAnyAccess(access: Record<string, unknown>): boolean {
  return (["read", "create", "update", "delete"] as const).some((rule) => access[rule] !== undefined)
}

/**
 * Check a model's `mcp` block and return what the AST carries, or refuse it, naming the model.
 * `parsed` is the block as read; the model's rules, fields and versions are what it is checked against.
 */
export function assertMcpIsServable(parsed: ParsedModelMcp, model: McpModelFacts): ModelMcpAst {
  const expose = assertExposeIsReadable(model.name, parsed)
  if (parsed.toolPrefix !== undefined && !TOOL_PREFIX.test(parsed.toolPrefix)) {
    throw new Error(`Model "${model.name}": \`mcp.toolPrefix\` "${parsed.toolPrefix}" must be letters, digits and underscores, starting with a letter.`)
  }
  assertFieldNamesExist(model, parsed)
  assertKeyIsExposed(model, parsed, expose)
  assertUpsertKeyIsServable(model, parsed, expose)
  assertChildrenAreCarried(model.name, parsed.children, expose)
  if (!hasAnyAccess(model.access)) {
    throw new Error(
      `Model "${model.name}": has an \`mcp\` block but no \`access\` rules, so it is not reachable through the API and the MCP could not serve it.`,
    )
  }
  for (const operation of expose) assertOperationIsServable(model, operation)
  return {
    description: parsed.description ?? "",
    expose,
    ...(parsed.toolPrefix !== undefined && { toolPrefix: parsed.toolPrefix }),
    ...(parsed.fields !== undefined && { fields: parsed.fields }),
    ...(parsed.confirmDelete === false && { confirmDelete: false as const }),
    ...(parsed.upsertKey !== undefined && { upsertKey: parsed.upsertKey }),
    ...(parsed.children !== undefined && { children: childrenAst(parsed.children) }),
  }
}

/** The children as the AST carries them: the ops checked, `max` and `via` only when written. */
function childrenAst(children: Record<string, ParsedMcpChild>): NonNullable<ModelMcpAst["children"]> {
  return Object.fromEntries(
    Object.entries(children).map(([relation, child]) => [
      relation,
      {
        ops: (child.ops ?? []).filter((op): op is McpChildOperationName => (CHILD_OPERATIONS as readonly string[]).includes(op)),
        ...(child.max !== undefined && { max: child.max }),
        ...(child.via !== undefined && { via: child.via }),
      },
    ]),
  )
}

/** The prefix a model's tools start with: its `toolPrefix`, else its table name. */
export function toolPrefixOf(model: Record<string, unknown>, toolPrefix: unknown): string {
  return typeof toolPrefix === "string" ? toolPrefix : resolveTableName(model)
}

/** Refuse two models whose tools would share names, naming both. */
export function assertToolPrefixesAreUnique(ast: unknown): void {
  const seen = new Map<string, string>()
  for (const model of astModels(ast)) {
    const mcp = objectAt(model, "annotations", "platform", "mcp")
    const name = model["name"]
    if (mcp === undefined || typeof name !== "string") continue
    const prefix = toolPrefixOf(model, mcp["toolPrefix"])
    const first = seen.get(prefix)
    if (first !== undefined) {
      throw new Error(
        `Models "${first}" and "${name}" both use the MCP tool prefix "${prefix}", so their tools would share names. Give one a different \`mcp.toolPrefix\`.`,
      )
    }
    seen.set(prefix, name)
  }
}
