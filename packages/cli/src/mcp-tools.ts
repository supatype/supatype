/**
 * Custom app MCP tools (`McpTool<>`, app MCP phase 3 spec sections 2 to 4): the checks on a
 * declaration, and what it becomes in the route manifest and, for a SQL tool, in the engine's AST.
 *
 * A tool is handed to the app's users' agents, so push refuses what it could not honour, naming the
 * tool and saying why, before anything is applied. The extractor reads a declaration as written
 * ({@link ParsedMcpTool}); `buildMcpTools` checks it and turns it into the manifest entry.
 */
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { ManifestMcpTool, ManifestMcpToolAccess, ManifestMcpToolSchema } from "@supatype/shared"
import { isJsonObject, pathInside } from "@supatype/shared"
import { functionsPathCandidatesFromProject, type SupatypeProjectConfig } from "./project-config.js"
import { astModels, objectAt } from "./ast-read.js"
import { toolPrefixOf } from "./model-mcp.js"
import { checkOneSelect } from "./mcp-sql-tools.js"
import type { EngineMcpToolAst } from "./schema-ast-v2.js"

/** The most bytes of an answer a tool may be cut to, and the default (contract 8.2). */
export const MCP_TOOL_MAX_OUTPUT_BYTES = 131072

const NAME = /^[A-Za-z0-9_]+$/
const MAX_NAME_LENGTH = 64

/** The Postgres types a SQL tool's input may take. */
const SQL_INPUT_TYPES = ["text", "uuid", "integer", "bigint", "numeric", "boolean", "date", "timestamptz", "jsonb"] as const
type SqlInputType = (typeof SQL_INPUT_TYPES)[number]

/** A tool input's type as the extractor read it. `unsupported` keeps the source text for nothing but a refusal. */
export type ParsedInputType =
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "enum"; values: Array<string | number> }
  | { kind: "list"; item: ParsedInputType }
  | { kind: "object"; fields: ParsedInputField[] }
  | { kind: "unsupported" }

export interface ParsedInputField {
  name: string
  optional: boolean
  type: ParsedInputType
}

/** One exported `McpTool<>`, as written. Any setting may be missing or unreadable. */
export interface ParsedMcpTool {
  /** The type alias's name, which names the tool in a refusal until its `name` is read. */
  alias: string
  name?: string
  description?: string
  function?: string
  sql?: string
  /** True when the `sql` was a template type holding a `${...}` placeholder. */
  sqlPlaceholder?: boolean
  sqlFile?: string
  readOnly?: boolean
  destructive?: boolean
  confirm?: false
  maxOutputBytes?: number
  input?: ParsedInputField[]
  describe?: Record<string, string>
  inputTypes?: Record<string, string>
  /** The access rule as the extractor wrote it for models. */
  access?: Record<string, unknown>
  /** Settings written but not readable as literals. */
  unreadable: string[]
}

/** What the checks need beyond the declaration. */
export interface McpToolContext {
  projectRoot: string
  /** Tool names the app MCP already serves, each with who owns it, for the collision check. */
  taken: ReadonlyMap<string, string>
}

const refuse = (name: string, message: string): never => {
  throw new Error(`McpTool "${name}": ${message}`)
}

/** Every tool name a model with an `mcp` block gets, with the model that owns it, plus `whoami`. */
export function generatedToolNames(ast: unknown): Map<string, string> {
  const taken = new Map<string, string>([["whoami", "the app MCP"]])
  for (const model of astModels(ast)) {
    const mcp = objectAt(model, "annotations", "platform", "mcp")
    if (mcp === undefined) continue
    const prefix = toolPrefixOf(model, mcp["toolPrefix"])
    const owner = String(model["name"])
    const expose = Array.isArray(mcp["expose"]) ? mcp["expose"].map(String) : []
    const suffixes = expose.flatMap((operation) => (operation === "read" ? ["list", "get"] : [operation]))
    if (mcp["upsertKey"] !== undefined) suffixes.push("bulk")
    for (const suffix of suffixes) taken.set(`${prefix}_${suffix}`, owner)
  }
  return taken
}

function assertName(tool: ParsedMcpTool, taken: Map<string, string>): string {
  const name = tool.name ?? tool.alias
  if (tool.name === undefined || !NAME.test(name) || name.length > MAX_NAME_LENGTH) {
    return refuse(name, "the name must be letters, digits and underscores, at most 64 characters")
  }
  const owner = taken.get(name)
  if (owner !== undefined) return refuse(name, `${owner} already has a tool with this name`)
  taken.set(name, "the schema")
  return name
}

function assertReadable(name: string, tool: ParsedMcpTool): void {
  const unreadable = tool.unreadable[0]
  if (unreadable !== undefined) {
    refuse(name, `${unreadable} could not be read. Write it as a literal, so what the agent sees is exactly what you declared`)
  }
  if (tool.description === undefined || tool.description.trim() === "") {
    refuse(name, "needs a description, one or two sentences for the agent")
  }
  if (tool.input === undefined) refuse(name, "needs an input, as in input: { id: string }, or input: {} for none")
  if (tool.access === undefined) refuse(name, "needs an access rule: LoggedIn, Public or Role<>")
}

/** The SQL text of a tool: its `sql`, or the contents of its `sqlFile`. Undefined for a function tool. */
function readSql(name: string, tool: ParsedMcpTool, projectRoot: string): string | undefined {
  if (tool.sqlFile !== undefined) {
    const file = resolve(projectRoot, tool.sqlFile)
    if (!pathInside(projectRoot, file)) return refuse(name, "sqlFile must be inside the project")
    if (!existsSync(file)) return refuse(name, `no file ${tool.sqlFile}`)
    return readFileSync(file, "utf8")
  }
  if (tool.sql === undefined) return undefined
  if (tool.sqlPlaceholder === true || tool.sql.includes("${")) {
    return refuse(name, "the SQL contains ${, which TypeScript reads as a placeholder. Move it to a sqlFile")
  }
  return tool.sql
}

function assertOneBacking(name: string, tool: ParsedMcpTool): "function" | "sql" {
  const given = [tool.function, tool.sql, tool.sqlFile].filter((value) => value !== undefined).length
  if (given !== 1) return refuse(name, "give one of function, sql or sqlFile")
  return tool.function !== undefined ? "function" : "sql"
}

const JSON_TYPE_MESSAGE = "must be a string, number, boolean, list or object of those"

/** The first field in `fields` (at any depth) whose type is not JSON-like, as a dotted path. */
function unsupportedPath(fields: readonly ParsedInputField[], prefix: string): string | undefined {
  for (const field of fields) {
    const path = `${prefix}.${field.name}`
    const found = unsupportedInType(field.type, path)
    if (found !== undefined) return found
  }
  return undefined
}

function unsupportedInType(type: ParsedInputType, path: string): string | undefined {
  if (type.kind === "unsupported") return path
  if (type.kind === "list") return unsupportedInType(type.item, path)
  if (type.kind === "object") return unsupportedPath(type.fields, path)
  return undefined
}

function schemaOfType(type: ParsedInputType): ManifestMcpToolSchema {
  switch (type.kind) {
    case "string":
      return { type: "string" }
    case "number":
      return { type: "number" }
    case "boolean":
      return { type: "boolean" }
    case "enum":
      return { type: typeof type.values[0] === "number" ? "number" : "string", enum: type.values }
    case "list":
      return { type: "array", items: schemaOfType(type.item) }
    case "object":
      return objectSchema(type.fields, {}, {})
    case "unsupported":
      return {}
  }
}

/** What an `inputTypes` entry changes about an input's schema, else its TypeScript type's schema stands. */
function schemaWithSqlType(base: ManifestMcpToolSchema, sqlType: string | undefined): ManifestMcpToolSchema {
  switch (sqlType) {
    case "uuid":
      return { ...base, type: "string", format: "uuid" }
    case "integer":
    case "bigint":
      return { ...base, type: "integer" }
    case "numeric":
      return { ...base, type: "number" }
    case "boolean":
      return { ...base, type: "boolean" }
    case "date":
      return { ...base, type: "string", format: "date" }
    case "timestamptz":
      return { ...base, type: "string", format: "date-time" }
    case "text":
      return { ...base, type: "string" }
    default:
      return base
  }
}

function objectSchema(
  fields: readonly ParsedInputField[],
  describe: Record<string, string>,
  inputTypes: Record<string, string>,
): ManifestMcpToolSchema & { type: "object"; properties: Record<string, ManifestMcpToolSchema>; required: string[] } {
  const properties: Record<string, ManifestMcpToolSchema> = {}
  for (const field of fields) {
    const text = describe[field.name]
    properties[field.name] = {
      ...schemaWithSqlType(schemaOfType(field.type), inputTypes[field.name]),
      ...(text !== undefined && { description: text }),
    }
  }
  return {
    type: "object",
    properties,
    required: fields.filter((field) => !field.optional).map((field) => field.name),
    additionalProperties: false,
  }
}

/**
 * The JSON Schema of a tool's input: its keys in order, the optional ones left out of `required`,
 * `describe` text as descriptions, and an `inputTypes` entry as the format or number type it implies.
 */
export function toolInputSchema(
  input: readonly ParsedInputField[],
  describe: Record<string, string> = {},
  inputTypes: Record<string, string> = {},
): ManifestMcpTool["input"] {
  return objectSchema(input, describe, inputTypes)
}

/** The Postgres type a SQL tool's argument has: its `inputTypes` entry, else its TypeScript type's default. */
function defaultSqlType(type: ParsedInputType): SqlInputType {
  switch (type.kind) {
    case "string":
    case "enum":
      return type.kind === "enum" && typeof type.values[0] === "number" ? "numeric" : "text"
    case "number":
      return "numeric"
    case "boolean":
      return "boolean"
    default:
      return "jsonb"
  }
}

function isSqlInputType(value: string): value is SqlInputType {
  return (SQL_INPUT_TYPES as readonly string[]).includes(value)
}

function sqlArgs(name: string, tool: ParsedMcpTool): Array<{ name: string; type: string }> {
  const declared = tool.inputTypes ?? {}
  return (tool.input ?? []).map((field) => {
    const type = declared[field.name]
    if (type !== undefined && !isSqlInputType(type)) {
      return refuse(name, `inputTypes.${field.name} "${type}" is not a type a SQL tool takes`)
    }
    return { name: field.name, type: type ?? defaultSqlType(field.type) }
  })
}

function assertInputTypeKeys(name: string, tool: ParsedMcpTool): void {
  const inputs = new Set((tool.input ?? []).map((field) => field.name))
  for (const key of Object.keys(tool.inputTypes ?? {})) {
    if (!inputs.has(key)) refuse(name, `inputTypes.${key} is not an input`)
  }
  for (const key of Object.keys(tool.describe ?? {})) {
    if (!inputs.has(key)) refuse(name, `describe.${key} is not an input`)
  }
}

const NEEDS_RECORD = "needs a record, and a tool has none. Use LoggedIn or Role<>"

/** A rule as the manifest encodes it, refusing one a tool cannot judge without a record. */
function toolAccess(name: string, rule: Record<string, unknown>): ManifestMcpToolAccess {
  const rules = (): ManifestMcpToolAccess[] => {
    const list = rule["rules"]
    return Array.isArray(list) ? list.map((inner) => toolAccess(name, objectAt(inner) ?? {})) : []
  }
  switch (rule["type"]) {
    case "public":
      return { kind: "public" }
    case "authenticated":
      return { kind: "logged_in" }
    case "role":
      return { kind: "role", roles: Array.isArray(rule["roles"]) ? rule["roles"].map(String) : [] }
    case "any":
      return { kind: "any", rules: rules() }
    case "all":
      return { kind: "all", rules: rules() }
    case "not":
      return { kind: "not", rule: toolAccess(name, objectAt(rule["rule"]) ?? {}) }
    case "owner":
      return refuse(name, `Owner<> ${NEEDS_RECORD}`)
    default:
      return refuse(name, `the access rule "${String(rule["type"])}" ${NEEDS_RECORD}`)
  }
}

function assertFlags(name: string, tool: ParsedMcpTool, kind: "function" | "sql"): { readOnly: boolean; destructive: boolean; confirm: boolean } {
  if (kind === "sql" && tool.readOnly === false) {
    return refuse(name, "a SQL tool is read-only. Back a writing tool with a function in functions/, whose writes run the model's hooks")
  }
  const readOnly = tool.readOnly ?? (kind === "sql" ? true : undefined)
  if (readOnly === undefined) return refuse(name, "readOnly must be true or false")
  if (readOnly && tool.destructive === true) return refuse(name, "a read-only tool cannot be destructive")
  const destructive = tool.destructive === true
  return { readOnly, destructive, confirm: destructive && tool.confirm !== false }
}

function assertMaxOutput(name: string, tool: ParsedMcpTool): number {
  const bytes = tool.maxOutputBytes ?? MCP_TOOL_MAX_OUTPUT_BYTES
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MCP_TOOL_MAX_OUTPUT_BYTES) {
    return refuse(name, `maxOutputBytes must be between 1 and ${MCP_TOOL_MAX_OUTPUT_BYTES}`)
  }
  return bytes
}

/** Check one tool and build its manifest entry, and the engine's entry when it is a SQL tool. */
function buildMcpTool(tool: ParsedMcpTool, ctx: McpToolContext, taken: Map<string, string>): { manifest: ManifestMcpTool; engine?: EngineMcpToolAst } {
  const name = assertName(tool, taken)
  assertReadable(name, tool)
  const kind = assertOneBacking(name, tool)
  const flags = assertFlags(name, tool, kind)
  const sql = readSql(name, tool, ctx.projectRoot)
  if (sql !== undefined && !checkOneSelect(sql)) {
    refuse(name, "the SQL must be one SELECT. Writes belong in a function tool")
  }
  assertInputTypeKeys(name, tool)
  const input = tool.input ?? []
  const bad = unsupportedPath(input, "input")
  if (bad !== undefined) refuse(name, `${bad} ${JSON_TYPE_MESSAGE}`)
  const access = toolAccess(name, tool.access ?? {})
  const max = assertMaxOutput(name, tool)
  const args = kind === "sql" ? sqlArgs(name, tool) : []
  const manifest: ManifestMcpTool = {
    name,
    description: tool.description ?? "",
    backing:
      kind === "function"
        ? { kind: "function", function: tool.function ?? "" }
        : { kind: "sql", function: `supatype_mcp.${name}`, args },
    input: toolInputSchema(input, tool.describe, tool.inputTypes),
    access,
    read_only: flags.readOnly,
    destructive: flags.destructive,
    confirm: flags.confirm,
    max_output_bytes: max,
  }
  return sql === undefined ? { manifest } : { manifest, engine: { name, args, sql } }
}

/** Check every declared tool, in declaration order, and build what the manifest and the engine carry. */
export function buildMcpTools(parsed: readonly ParsedMcpTool[], ctx: McpToolContext): { tools: ManifestMcpTool[]; sql: EngineMcpToolAst[] } {
  const taken = new Map(ctx.taken)
  const built = parsed.map((tool) => buildMcpTool(tool, ctx, taken))
  return {
    tools: built.map((entry) => entry.manifest),
    sql: built.flatMap((entry) => (entry.engine === undefined ? [] : [entry.engine])),
  }
}

function isManifestTool(value: unknown): value is ManifestMcpTool {
  return isJsonObject(value) && typeof value["name"] === "string" && isJsonObject(value["backing"]) && isJsonObject(value["input"])
}

/** The custom tools an AST carries, as the manifest writes them; none for one that has none or is not one. */
export function mcpToolsOf(ast: unknown): ManifestMcpTool[] {
  const tools = isJsonObject(ast) ? ast["mcpTools"] : undefined
  return Array.isArray(tools) ? tools.filter(isManifestTool) : []
}

/** True when `<functions dir>/<fn>/index.ts` exists in any candidate functions directory. */
function functionExists(fn: string, config: SupatypeProjectConfig, cwd: string): boolean {
  return functionsPathCandidatesFromProject(config, cwd).some((dir) => existsSync(resolve(dir, fn, "index.ts")))
}

/** Refuse a function tool whose directory has no `index.ts`. Needs the project's config, so it runs after extraction. */
export function assertMcpToolFunctions(ast: unknown, config: SupatypeProjectConfig, cwd: string): void {
  for (const tool of mcpToolsOf(ast)) {
    if (tool.backing.kind === "function" && !functionExists(tool.backing.function, config, cwd)) {
      refuse(tool.name, `no functions/${tool.backing.function}/index.ts`)
    }
  }
}
