/**
 * The route manifest's `mcp_app` key (app MCP contract, section 2): what `mcp.app` in the config and
 * each model's `mcp` block add up to, in the shape the server that serves the app MCP reads.
 *
 * Absent means off, so a project that has not turned it on carries no key: the map is empty and the
 * manifest write removes the key. Like `cache`, the declaration travels on the manifest and not
 * through the engine's AST, which drops platform keys it does not know.
 */
import { MAX_CHILDREN, type ManifestMcpApp, type ManifestChild, type ManifestMcpField, type ManifestMcpModel, type McpAppMap } from "@supatype/shared"
import { astModels, objectAt, primaryKeyColumns } from "./ast-read.js"
import { columnNamesOf, resolveTableName } from "./augmentation-generator.js"
import { columnFieldsOf } from "./engine-columns.js"
import { mcpAppSettings, type ManifestConfigInput } from "./mcp-app-settings.js"
import { mcpToolsOf } from "./mcp-tools.js"
import { toolPrefixOf, type McpOperationName } from "./model-mcp.js"
import { backReferences, childKindOf, childrenOf, foreignKeyColumns, readChild, referencedColumns } from "./model-mcp-children.js"
import { keepsDrafts, resolveVersionsOptions } from "./model-versioning.js"
import { callerOwnedIds } from "./owner-default.js"
import { defaultPgTypeForKind } from "./schema-ast-v2.js"

type Meta = Record<string, unknown>

/** Postgres's own short names for the types the AST spells out. */
const PG_TYPE_ALIASES: Readonly<Record<string, string>> = {
  "timestamp with time zone": "timestamptz",
  "timestamp without time zone": "timestamp",
  "double precision": "float8",
}

/** The Postgres type name of a column: its declared type, else its kind's, lowercase and without a size. */
function pgTypeOf(meta: Meta): string {
  const db = objectAt(meta, "annotations", "db")
  const declared = typeof db?.["pgType"] === "string" ? db["pgType"] : defaultPgTypeForKind(String(meta["kind"]))
  const lower = declared.toLowerCase().replace(/\(.*\)/, "").trim()
  const element = db?.["elementType"]
  if (lower === "array") return `${typeof element === "string" ? element.toLowerCase() : "text"}[]`
  return PG_TYPE_ALIASES[lower] ?? lower
}

/** True when the database or the server fills the column: the agent is never asked for it. */
function isServerFilled(meta: Meta, ownedByCaller: boolean): boolean {
  if (ownedByCaller) return true
  const kind = meta["kind"]
  if (kind === "serial" || kind === "bigSerial") return true
  if (meta["serverGenerated"] === true || objectAt(meta, "annotations", "db")?.["serverGenerated"] === true) return true
  if (meta["generated"] !== undefined || meta["identity"] === "always") return true
  return meta["primaryKey"] === true && objectAt(meta, "default")?.["kind"] === "genRandomUuid"
}

/** True when an insert must supply the column: required, with no default and nothing to fill it. */
function isSuppliedOnInsert(meta: Meta, writable: boolean): boolean {
  return writable && meta["required"] === true && meta["default"] === undefined && meta["identity"] === undefined
}

function fieldEntry(column: string, meta: Meta, facts: { restricted: boolean; owned: boolean; description: string | undefined }): ManifestMcpField {
  const writable = !isServerFilled(meta, facts.owned)
  const values = meta["values"]
  return {
    name: column,
    type: pgTypeOf(meta),
    readable: !facts.restricted,
    writable,
    required: isSuppliedOnInsert(meta, writable),
    enum: meta["kind"] === "enum" && Array.isArray(values) ? values.map(String) : null,
    description: facts.description ?? null,
  }
}

/** The exposed fields of a model as the manifest lists them, in schema order. */
function exposedFields(model: Meta, mcp: Meta): ManifestMcpField[] {
  const declared = objectAt(model, "fields") ?? {}
  const metas: Record<string, Meta> = {}
  for (const [name, meta] of Object.entries(declared)) {
    const fieldMeta = objectAt(meta)
    if (fieldMeta !== undefined) metas[name] = fieldMeta
  }
  const columns = columnFieldsOf({ fields: metas, options: objectAt(model, "options") })
  const access = objectAt(model, "annotations", "platform", "access")
  const rules = objectAt(access, "fields")
  const owned = callerOwnedIds(access?.["create"], metas)
  const only = objectAt(mcp, "fields")?.["only"]
  const described = objectAt(mcp, "fields", "describe") ?? {}
  return Object.entries(columns).flatMap(([name, meta]) => {
    return columnNamesOf(name, meta).flatMap((column) => {
      if (Array.isArray(only) && !only.includes(name) && !only.includes(column)) return []
      const text = described[name] ?? described[column]
      return [
        fieldEntry(column, meta, {
          restricted: objectAt(rules, column)?.["read"] !== undefined,
          owned: owned.has(name),
          description: typeof text === "string" ? text : undefined,
        }),
      ]
    })
  })
}

/** The operations a model's `mcp.expose` lists, as written. */
export function operationsOf(mcp: Meta): McpOperationName[] {
  const expose = mcp["expose"]
  return Array.isArray(expose) ? expose.filter((name): name is McpOperationName => typeof name === "string") as McpOperationName[] : []
}

/** One `children` relation as the manifest lists it, or none when its child is missing. Push has already checked the child and its key exist. */
function childEntry(models: readonly Meta[], parent: Meta, relation: string, declared: unknown, schema: string): ManifestChild | undefined {
  const child = models.find((model) => model["name"] === objectAt(parent, "fields", relation)?.["target"])
  if (child === undefined) return undefined
  const { ops, max, via } = readChild(declared)
  const back = via ?? backReferences(child, String(parent["name"]))[0]
  const kind = childKindOf(parent, relation)
  if (back === undefined || kind === undefined) return undefined
  return {
    field: relation,
    kind,
    table: resolveTableName(child),
    schema,
    foreign_key: foreignKeyColumns(child, back),
    references: referencedColumns(parent),
    ops,
    max: kind === "hasOne" ? 1 : (max ?? MAX_CHILDREN),
  }
}

/** The relations a model declares in `children`, as the manifest lists them. Empty when it declares none. */
export function childEntries(models: readonly Meta[], parent: Meta, schema: string): ManifestChild[] {
  return Object.entries(childrenOf(parent) ?? {}).flatMap(([relation, declared]) => childEntry(models, parent, relation, declared, schema) ?? [])
}

/** The schema the project's tables live in: `schema.pg_schema`, else `public`. */
export function pgSchemaOf(config: Pick<ManifestConfigInput, "schema">): string {
  return config.schema?.pg_schema ?? "public"
}

function modelEntry(models: readonly Meta[], model: Meta, mcp: Meta, schema: string): ManifestMcpModel {
  // The tools carry the model's `children` only when it opts in with `mcp.children: true`.
  const children = mcp["children"] === true ? childEntries(models, model, schema) : []
  return {
    model: String(model["name"]),
    schema,
    table: resolveTableName(model),
    description: String(mcp["description"] ?? ""),
    tool_prefix: toolPrefixOf(model, mcp["toolPrefix"]),
    operations: operationsOf(mcp),
    key: primaryKeyColumns(objectAt(model, "fields")),
    fields: exposedFields(model, mcp),
    confirm_delete: mcp["confirmDelete"] !== false,
    versions: resolveVersionsOptions(objectAt(model, "options")?.["versions"]) !== undefined,
    drafts: keepsDrafts(model),
    ...(typeof mcp["upsertKey"] === "string" && { upsert_key: mcp["upsertKey"] }),
    ...(children.length > 0 && { children }),
  }
}

/**
 * The manifest's `mcp_app` for `ast` and `config`: the whole entry when `mcp.app.enabled` is true,
 * else an empty map, which removes the key. `disabled_operations` is Studio's to write, so a push
 * always sends it empty.
 */
export function manifestMcpApp(ast: unknown, config: ManifestConfigInput): McpAppMap {
  const settings = mcpAppSettings(config)
  if (settings === undefined) return {}
  const schema = pgSchemaOf(config)
  const all = astModels(ast)
  const models = all.flatMap((model) => {
    const mcp = objectAt(model, "annotations", "platform", "mcp")
    return mcp === undefined ? [] : [modelEntry(all, model, mcp, schema)]
  })
  const tools = mcpToolsOf(ast)
  const app: ManifestMcpApp = {
    enabled: true,
    ...(settings.name !== undefined && { name: settings.name }),
    ...(settings.instructions !== undefined && { instructions: settings.instructions }),
    ...(settings.consentUrl !== undefined && { consent_url: settings.consentUrl }),
    dynamic_registration: settings.dynamicRegistration,
    disabled_operations: {},
    models,
    ...(tools.length > 0 && { tools }),
    ...(settings.limits !== undefined && { limits: settings.limits }),
  }
  return app
}
