/**
 * The route manifest's maps (`hooks`, `validators`, `cache`, `tables`), the hook deploy body that
 * carries them to a stack, and how a hook handler is flattened for that body and put back. The CLI writes the
 * maps for a local stack and sends the body to a linked one; the self-host control plane reads the
 * body and writes the same maps. Each kept its own copy of these until both drew them from here.
 */
import { isErasureMap, isIntegrationMap, isSourceMap, type ErasureMap, type IntegrationMap, type SourceMap } from "@supatype/types"
import { isArrayOf, isBoolean, isCount, isJsonObject, isNumber, isOneOf, isRecordOf, isShape, isString, isUnknown, nullable, optional, type FromShape, type Guard, type Optional } from "./json.js"

/** One hook or validator entry, in the shape the server's `proxy.RouteManifest` reads. */
export interface ManifestHookEntry {
  function: string
  timeout?: number
  onUnavailable?: "reject" | "log"
  /** The most rows one after-hook call carries. Absent means the server's default. */
  rowsPerCall?: number
  /** `false` lets later saves pass a large one still being sent. Absent means they wait. */
  waitForLargeSaves?: boolean
}

/** One table's cache declaration, as the manifest carries it. */
export interface ManifestCacheEntry {
  enabled?: boolean
  maxTtl?: number
  public?: boolean
  rows?: boolean
}

/** Table to event (hooks) or column (validators) to the entry. */
export type HookMap = Record<string, Record<string, ManifestHookEntry>>

/** Table to its cache declaration. */
export type CacheMap = Record<string, ManifestCacheEntry>

/** Which columns an after-hook's rows carry: `"safe"` leaves out restricted columns, `"all"` keeps them. */
export type AfterHookColumns = "safe" | "all"

/**
 * One hooked table, as the after-hook listener reads it: what each after-hook's rows carry (a
 * missing event means `"safe"`), the columns with a field `read` rule, and the key columns in order.
 *
 * A map of its own beside `hooks` rather than keys inside a `hooks` table entry, because a released
 * server reads every key of such an entry as a hook event and would refuse the whole manifest.
 */
export interface ManifestTableEntry {
  columns: { afterChange?: AfterHookColumns; afterDelete?: AfterHookColumns }
  restrictedColumns: string[]
  primaryKey: string[]
}

/** Table to its after-hook column settings and key. */
export type TableMap = Record<string, ManifestTableEntry>

/** One field of a model, as an agent reads it: its column, its kind in the schema, and whether it is required. */
export interface ManifestModelField {
  name: string
  type: string
  required?: boolean
}

/**
 * One model's summary, for a reader that wants to know what the project holds without the schema
 * file: its Studio label when the schema sets one (`label` in the model's options), whether it keeps
 * versions, and its fields. No access rules and no defaults. Every key is left out when empty, so a
 * reader that predates the map ignores it and a manifest without it means "no summary".
 */
export interface ManifestModelEntry {
  label?: string
  /** The Postgres table, left out when it is the model name. */
  table?: string
  /**
   * The key column, left out when it is `id`. A list of every key column, in declared order, for a
   * model with a composite key: a reader must address a record by all of them, never by the first.
   */
  primaryKey?: string | string[]
  /** True when the model keeps drafts; left out otherwise. */
  drafts?: boolean
  versions?: boolean
  /** `"semver"` when the model labels each version with major, minor and patch; left out otherwise. */
  versions_labels?: VersionLabels
  /**
   * The relations whose rows are part of each version of a record (`versions.include`), by relation
   * field name; left out when none. The server reads it to route a version's bump, summary and
   * expected version, and Studio to show what a version holds.
   */
  versions_include?: string[]
  fields?: ManifestModelField[]
  /** The relations that may be written with a record of this model (`children`), left out when none. */
  children?: ManifestChild[]
}

/**
 * Model name to its summary. A map of its own rather than more keys in `tables`: `tables` holds only
 * hooked tables and is keyed by table, while this holds every model, keyed by the name the schema gives it.
 */
export type ModelMap = Record<string, ManifestModelEntry>

/** One exposed field of a model in the app MCP's manifest entry, as the MCP builds an input schema from it. */
export interface ManifestMcpField {
  name: string
  /** The Postgres type name. */
  type: string
  /** False only when the field has a field-level read rule: the value can come back null. */
  readable: boolean
  /** False for owner columns, generated keys, server timestamps and computed fields. */
  writable: boolean
  /** True when an insert must supply it. */
  required: boolean
  /** The allowed values of an enum field, else null. */
  enum: string[] | null
  /** The developer's description of the field, else null. */
  description: string | null
}

/** What a parent's tools may do to the children of one relation, in the order they are listed. */
export const CHILD_OPERATIONS = ["create", "update", "delete"] as const
export type ChildOperation = (typeof CHILD_OPERATIONS)[number]

/** Most children of one relation in one call: the default and the ceiling. */
export const MAX_CHILDREN = 50

/** How versions are labelled: `"semver"` gives each one a major, minor and patch number. */
export type VersionLabels = "semver"

/** A child relation is a list of rows (`hasMany`) or one detail row (`hasOne`). */
export const CHILD_KINDS = ["hasMany", "hasOne"] as const
export type ChildKind = (typeof CHILD_KINDS)[number]

/** One relation written together with its parent (`children` on the model; the MCP tools carry it when `mcp.children` is true). */
export interface ManifestChild {
  /** The parent's `HasMany` or `HasOne` field the relation is declared on. */
  field: string
  /**
   * `hasMany` or `hasOne`. A manifest written before has-one children carries no `kind`, and every
   * child in it is a `hasMany`: read it through {@link childKind}. A `hasOne` has `max` 1 and no
   * `delete` op.
   */
  kind?: ChildKind
  /** The child's table and schema. */
  table: string
  schema: string
  /** The child's columns that hold the parent's key. */
  foreign_key: string[]
  /** The parent's key columns `foreign_key` points at. */
  references: string[]
  ops: ChildOperation[]
  /** Most children of this relation in one call. */
  max: number
}

/** The name this shape had when only the MCP tools could write children. */
export type ManifestMcpChild = ManifestChild

/** The kind of a child; one with no `kind` comes from a manifest that only knew lists, so it is a `hasMany`. */
export function childKind(child: Pick<ManifestChild, "kind">): ChildKind {
  return child.kind ?? "hasMany"
}

/** One model the app MCP exposes. */
export interface ManifestMcpModel {
  model: string
  schema: string
  table: string
  description: string
  tool_prefix: string
  operations: Array<"read" | "create" | "update" | "delete" | "publish">
  key: string[]
  fields: ManifestMcpField[]
  confirm_delete: boolean
  versions: boolean
  /** True when the model keeps drafts: its live row changes only by publishing. Absent in older manifests. */
  drafts?: boolean
  /** The field `<tool_prefix>_bulk` upserts by. Absent unless the model sets `mcp.upsertKey`. */
  upsert_key?: string
  /** The relations written through this model's tools. Absent unless the model sets `mcp.children`. */
  children?: ManifestChild[]
}

/**
 * Who may call a custom tool. A tool has no record, so only rules that need none: `public`,
 * `logged_in`, `role` and the `any`, `all` and `not` of those.
 */
export type ManifestMcpToolAccess =
  | { kind: "public" }
  | { kind: "logged_in" }
  | { kind: "role"; roles: string[] }
  | { kind: "any"; rules: ManifestMcpToolAccess[] }
  | { kind: "all"; rules: ManifestMcpToolAccess[] }
  | { kind: "not"; rule: ManifestMcpToolAccess }

/**
 * What runs a custom tool: a project function in `functions/`, or the Postgres function push made
 * from the tool's SQL (named with its argument order and types). The SQL is never in the manifest.
 */
export type ManifestMcpToolBacking =
  | { kind: "function"; function: string }
  | { kind: "sql"; function: string; args: Array<{ name: string; type: string }> }

/** A JSON Schema node of a custom tool's input, in the subset push writes. */
export interface ManifestMcpToolSchema {
  type?: string
  format?: string
  enum?: Array<string | number | boolean | null>
  description?: string
  items?: ManifestMcpToolSchema
  properties?: Record<string, ManifestMcpToolSchema>
  required?: string[]
  additionalProperties?: false
}

/** One custom tool the app MCP serves beside the generated ones. */
export interface ManifestMcpTool {
  name: string
  description: string
  backing: ManifestMcpToolBacking
  /** An object schema, `additionalProperties: false`. */
  input: ManifestMcpToolSchema & { type: "object"; properties: Record<string, ManifestMcpToolSchema>; required: string[] }
  access: ManifestMcpToolAccess
  read_only: boolean
  destructive: boolean
  /** True when the tool asks the person first: it is destructive and did not set `confirm: false`. */
  confirm: boolean
  max_output_bytes: number
}

/** What `supatype.config.ts`'s `mcp.app` and the models' `mcp` blocks become: the manifest's `mcp_app` key. */
export interface ManifestMcpApp {
  enabled: boolean
  name?: string
  instructions?: string
  /** Absent means the default consent page. */
  consent_url?: string
  dynamic_registration: boolean
  /** The narrow-only runtime switch, written by Studio. Always empty from a push. */
  disabled_operations: Record<string, string[] | "all">
  models: ManifestMcpModel[]
  /** Custom tools, in schema order. Absent or empty when the schema declares none. */
  tools?: ManifestMcpTool[]
  /** The caps the project asks for on its app MCP. An absent key means the deployment default. */
  limits?: ManifestMcpLimits
}

/** `mcp_app.limits`: whole numbers of at least 1, each optional. The platform holds each to its own ceiling. */
export interface ManifestMcpLimits {
  per_user_in_flight?: number
  per_user_per_minute?: number
  per_project_in_flight?: number
}

/** The `mcp_app` map: the whole entry, or empty, which removes the key (absent means off). */
export type McpAppMap = ManifestMcpApp | Record<string, never>

/**
 * One timed job, as the manifest's `schedules` key carries it: the function to call, how long the call
 * may take in milliseconds, and when. Exactly one of `every` (whole seconds, at least 60) and `cron`
 * (five fields, read in UTC) is set.
 */
export interface ManifestSchedule {
  function: string
  timeout: number
  every?: number
  cron?: string
}

/** Job name to its schedule. Empty removes the key (absent means no timed jobs). */
export type ScheduleMap = Record<string, ManifestSchedule>

const isScheduleShape = isShape({ function: isString, timeout: isNumber, every: optional(isNumber), cron: optional(isString) })

/** True for one schedule entry: its shape, and exactly one of `every` and `cron`. */
export const isScheduleEntry: Guard<ManifestSchedule> = (value): value is ManifestSchedule =>
  isScheduleShape(value) && (value.every === undefined) !== (value.cron === undefined)

/** The `schedules` map: every entry names its function, its timeout and exactly one of `every` and `cron`. */
export const isScheduleMap = isRecordOf(isScheduleEntry)

/**
 * One model that rebuilds the project's static sites, as the manifest's `site_rebuild` carries it:
 * the model's name (the server reports changes by it), which sites (`"all"`, or names once a
 * project has several) and, for a model whose rows appear by time, the column that holds the time.
 */
export interface ManifestSiteRebuildEntry {
  model: string
  sites: "all" | string[]
  visibleAt?: string
}

/** Table, as Postgres keeps the name, to what a committed change to it does to the sites. */
export type SiteRebuildMap = Record<string, ManifestSiteRebuildEntry>

/** The name of an environment variable that holds a secret. The value never travels. */
export interface ManifestSecretName {
  env: string
}

/**
 * Where a rebuild request goes, as the manifest's `site_rebuild_target` carries it. Secrets are
 * names only: the stack reads the value from its own environment, so a push never sends one. A
 * webhook's `url` is the address, or `{ env: NAME }` when the address is itself the secret (a build
 * hook URL): the sender then reads it at send time, as it reads the signing secret.
 */
export type ManifestSiteRebuildTarget =
  | { kind: "github"; repo: string; event?: string; token: ManifestSecretName }
  | { kind: "webhook"; url: string | ManifestSecretName; secret: ManifestSecretName }
  | { kind: "supatype" }

/** The `site_rebuild_target` map: the target, or empty, which removes the key (absent means no target). */
export type SiteRebuildTargetMap = ManifestSiteRebuildTarget | Record<string, never>

const isSecretName = isShape({ env: isString })

/** One schema-declared outbound webhook, as the manifest's `webhooks` key carries it. */
export interface ManifestWebhookEntry {
  model: string
  events: ("create" | "update" | "delete")[]
  url: string | ManifestSecretName
  secret: ManifestSecretName
}

/** Table, then webhook name, to its declaration. Empty removes the key. */
export type WebhookMap = Record<string, Record<string, ManifestWebhookEntry>>

const isDeclaredWebhookUrl = (value: unknown): value is string | ManifestSecretName => isString(value) || isSecretName(value)
const isWebhookEventList = (value: unknown): value is ("create" | "update" | "delete")[] =>
  isArrayOf(isOneOf(["create", "update", "delete"] as const))(value) && value.length > 0
const isWebhookEntry = isShape({
  model: isString,
  events: isWebhookEventList,
  url: isDeclaredWebhookUrl,
  secret: isSecretName,
})

/** The `webhooks` map: each table to webhook name to its model, events, url and secret name. */
export const isWebhookMap = isRecordOf(isRecordOf(isWebhookEntry))

export type EmailValue = string | number | boolean

export const EMAIL_CHECKS = ["neq", "gt", "lt", "in", "empty"] as const

/** Checks on one column, all of which must be so. `empty` is no value or an empty text. */
export interface EmailChecks {
  neq?: EmailValue
  gt?: EmailValue
  lt?: EmailValue
  in?: EmailValue[]
  empty?: boolean
}

/** A value the column must equal, or checks it must pass. */
export type EmailCondition = EmailValue | EmailChecks

/** One declared email, as the manifest's `emails` key carries it. */
export interface ManifestEmailEntry {
  model: string
  events: ("create" | "update")[]
  /** Column to what it must hold; all must be so. */
  when?: Record<string, EmailCondition>
  to: { column: string } | ManifestSecretName
  /** Merge tag name (the schema field name) to column. */
  details: Record<string, string>
  /** How many times one address may get it in a day. Absent, the server's own number. */
  perAddressPerDay?: number
}

/** Table, then email name, to its declaration. Empty removes the key. */
export type EmailMap = Record<string, Record<string, ManifestEmailEntry>>

const isEmailEventList = (value: unknown): value is ("create" | "update")[] =>
  isArrayOf(isOneOf(["create", "update"] as const))(value) && value.length > 0
const isColumnName = isShape({ column: isString })
const isRecipient = (value: unknown): value is { column: string } | ManifestSecretName => isColumnName(value) || isSecretName(value)
export const isEmailValue = (value: unknown): value is EmailValue => isString(value) || isNumber(value) || isBoolean(value)
const isCheckName = isOneOf(EMAIL_CHECKS)
const hasEmailChecks = isShape({
  neq: optional(isEmailValue),
  gt: optional(isEmailValue),
  lt: optional(isEmailValue),
  in: optional((value): value is EmailValue[] => isArrayOf(isEmailValue)(value) && value.length > 0),
  empty: optional(isBoolean),
})
/** The server refuses a check it does not know, and one that checks nothing, so neither is sent. */
export const isEmailCondition = (value: unknown): value is EmailCondition =>
  isEmailValue(value) || (hasEmailChecks(value) && Object.keys(value).length > 0 && Object.keys(value).every(isCheckName))
const isEmailEntry = isShape({
  model: isString,
  events: isEmailEventList,
  when: optional(isRecordOf(isEmailCondition)),
  to: isRecipient,
  details: isRecordOf(isString),
  perAddressPerDay: optional(isCount),
})

/** The `emails` map: each table to email name to its model, events, recipient and details. */
export const isEmailMap = isRecordOf(isRecordOf(isEmailEntry))

/** The `site_rebuild` map: each entry names its model, its sites and, when set, its visibility column. */
export const isSiteRebuildMap = isRecordOf(
  isShape({
    model: isString,
    sites: (value): value is "all" | string[] => value === "all" || (Array.isArray(value) && value.length > 0 && value.every(isString)),
    visibleAt: optional(isString),
  }),
)

const isGithubTarget = isShape({ kind: isOneOf(["github"]), repo: isString, event: optional(isString), token: isSecretName })
const isWebhookUrl = (value: unknown): value is string | ManifestSecretName => isString(value) || isSecretName(value)
const isWebhookTarget = isShape({ kind: isOneOf(["webhook"]), url: isWebhookUrl, secret: isSecretName })
const isSupatypeTarget = (value: unknown): value is { kind: "supatype" } =>
  isJsonObject(value) && Object.keys(value).length === 1 && value["kind"] === "supatype"

/** The `site_rebuild_target` map: empty (no target), or one GitHub, webhook or Supatype target. */
export function isSiteRebuildTargetMap(value: unknown): value is SiteRebuildTargetMap {
  return isJsonObject(value) && (Object.keys(value).length === 0 || isGithubTarget(value) || isWebhookTarget(value) || isSupatypeTarget(value))
}

/**
 * One function's own CORS: "self" hands preflight and response headers to its code, and `origins`
 * replaces the project's list on its path.
 */
export type FunctionCors = "self" | { origins: string[] }

/** Function name to its own CORS. A function not named follows the project's list. */
export type FunctionCorsMap = Record<string, FunctionCors>

const isFunctionCors = (value: unknown): value is FunctionCors =>
  value === "self" || (isJsonObject(value) && Object.keys(value).length === 1 && isArrayOf(isString)(value["origins"]))

/** The `function_cors` map: each function name to "self" or its origins. */
export const isFunctionCorsMap: Guard<FunctionCorsMap> = isRecordOf(isFunctionCors)

/** The manifest's maps, keyed as the manifest keys them. */
export interface ManifestMaps {
  hooks: HookMap
  validators: HookMap
  cache: CacheMap
  tables: TableMap
  models: ModelMap
  mcp_app: McpAppMap
  /** The timed jobs, by name. Empty when the config has none, which removes the key. */
  schedules: ScheduleMap
  /** Each function's own CORS. Empty when none sets one, which removes the key. */
  function_cors: FunctionCorsMap
  /**
   * The integration definitions, by name. Optional on the type so a producer that does not compile
   * them (the schema reader) need not name them; the CLI sets it from the project's definitions.
   */
  integrations?: IntegrationMap
  /** Each synced model's source, by table. Empty when no model declares one. */
  sources: SourceMap
  /** Each model's erasure columns, by table. Empty when none declares them. */
  erasure: ErasureMap
  /** The models that rebuild the static sites, by table. Empty when none declares `site`. */
  site_rebuild: SiteRebuildMap
  /** Where a rebuild goes, from the config's `build.rebuild.target`. Empty when the config has none. */
  site_rebuild_target: SiteRebuildTargetMap
  /** Schema-declared outbound webhooks, by table then webhook name. Empty when none are declared. */
  webhooks?: WebhookMap
  /** Declared emails, by table then email name. Empty when none are declared. */
  emails?: EmailMap
}

const isHookEntry = isShape({
  function: isString,
  timeout: optional(isNumber),
  onUnavailable: optional(isOneOf(["reject", "log"])),
  rowsPerCall: optional(isNumber),
  waitForLargeSaves: optional(isBoolean),
})

/** A hook or validator map: every entry names its function. */
export const isHookMap = isRecordOf(isRecordOf(isHookEntry))

/** A cache map: each entry carries only what the manifest reads, each of its type. */
export const isCacheMap = isRecordOf(
  isShape({ enabled: optional(isBoolean), public: optional(isBoolean), rows: optional(isBoolean), maxTtl: optional(isNumber) }),
)

const isAfterHookColumns = optional(isOneOf(["safe", "all"]))

/** A table map: each entry's columns per after-hook, restricted columns and key, each of its type. */
export const isTableMap = isRecordOf(
  isShape({
    columns: isShape({ afterChange: isAfterHookColumns, afterDelete: isAfterHookColumns }),
    restrictedColumns: isArrayOf(isString),
    primaryKey: isArrayOf(isString),
  }),
)

/** One relation written with its parent, as the manifest lists it. */
export const isChild = isShape({
  field: isString,
  kind: optional(isOneOf(CHILD_KINDS)),
  table: isString,
  schema: isString,
  foreign_key: isArrayOf(isString),
  references: isArrayOf(isString),
  ops: isArrayOf(isOneOf(CHILD_OPERATIONS)),
  max: isNumber,
})

/** The name this guard had when only the MCP tools could write children. */
export const isMcpChild = isChild

const isModelField = isShape({ name: isString, type: isString, required: optional(isBoolean) })

/** A model's key: one column's name, or every column of a composite key, in declared order. */
const isModelKey: Guard<string | string[]> = (value): value is string | string[] =>
  isString(value) || (Array.isArray(value) && value.length > 0 && value.every(isString))

/** A model map: each entry's label, table, key, drafts and versions flags, fields and children, each of its type. */
export const isModelMap = isRecordOf(
  isShape({
    label: optional(isString),
    table: optional(isString),
    primaryKey: optional(isModelKey),
    drafts: optional(isBoolean),
    versions: optional(isBoolean),
    versions_labels: optional(isOneOf(["semver"])),
    versions_include: optional(isArrayOf(isString)),
    fields: optional(isArrayOf(isModelField)),
    children: optional(isArrayOf(isChild)),
  }),
)

const isMcpOperation = isOneOf(["read", "create", "update", "delete", "publish"])

export const isMcpField = isShape({
  name: isString,
  type: isString,
  readable: isBoolean,
  writable: isBoolean,
  required: isBoolean,
  enum: nullable(isArrayOf(isString)),
  description: nullable(isString),
})

const isMcpModel = isShape({
  model: isString,
  schema: isString,
  table: isString,
  description: isString,
  tool_prefix: isString,
  operations: isArrayOf(isMcpOperation),
  key: isArrayOf(isString),
  fields: isArrayOf(isMcpField),
  confirm_delete: isBoolean,
  versions: isBoolean,
  drafts: optional(isBoolean),
  upsert_key: optional(isString),
  children: optional(isArrayOf(isChild)),
})

const isMcpToolAccess: Guard<ManifestMcpToolAccess> = (value): value is ManifestMcpToolAccess => {
  if (!isJsonObject(value)) return false
  switch (value["kind"]) {
    case "public":
    case "logged_in":
      return true
    case "role":
      return isArrayOf(isString)(value["roles"])
    case "any":
    case "all":
      return isArrayOf(isMcpToolAccess)(value["rules"])
    case "not":
      return isMcpToolAccess(value["rule"])
    default:
      return false
  }
}

const isMcpToolBacking = (value: unknown): value is ManifestMcpToolBacking => {
  if (!isJsonObject(value) || !isString(value["function"])) return false
  if (value["kind"] === "function") return true
  return value["kind"] === "sql" && isArrayOf(isShape({ name: isString, type: isString }))(value["args"])
}

const isMcpToolInput = (value: unknown): value is ManifestMcpTool["input"] =>
  isJsonObject(value) && value["type"] === "object" && isJsonObject(value["properties"]) && isArrayOf(isString)(value["required"])

/** True for one custom tool as the manifest and `GET /admin/v1/config/mcp` carry it. */
export const isMcpTool: Guard<ManifestMcpTool> = isShape({
  name: isString,
  description: isString,
  backing: isMcpToolBacking,
  input: isMcpToolInput,
  access: isMcpToolAccess,
  read_only: isBoolean,
  destructive: isBoolean,
  confirm: isBoolean,
  max_output_bytes: isNumber,
})

const isMcpLimits = isShape({
  per_user_in_flight: optional(isNumber),
  per_user_per_minute: optional(isNumber),
  per_project_in_flight: optional(isNumber),
})

const isMcpApp = isShape({
  enabled: isBoolean,
  name: optional(isString),
  instructions: optional(isString),
  consent_url: optional(isString),
  dynamic_registration: isBoolean,
  disabled_operations: isRecordOf((value): value is string[] | "all" => value === "all" || isArrayOf(isString)(value)),
  models: isArrayOf(isMcpModel),
  tools: optional(isArrayOf(isMcpTool)),
  limits: optional(isMcpLimits),
})

/** The `mcp_app` map: empty (off), or the whole entry with each model and field of its type. */
export function isMcpAppMap(value: unknown): value is McpAppMap {
  return isJsonObject(value) && (Object.keys(value).length === 0 || isMcpApp(value))
}

/**
 * Every map a deploy body carries beside its handlers: the manifest key it is written under, the key
 * the body sends it as (`map` for the hook map, the manifest's `hooks`), the guard its shape is checked
 * with, and what a refusal says it expected. One list, so a new map is named here once and the body's
 * shape, the control plane's checks and the CLI's "is there anything to send" all follow.
 */
export const DEPLOY_MAPS = [
  { key: "hooks", bodyKey: "map", guard: isHookMap, expects: "table to event or column to settings that name a function" },
  { key: "validators", bodyKey: "validators", guard: isHookMap, expects: "table to event or column to settings that name a function" },
  { key: "cache", bodyKey: "cache", guard: isCacheMap, expects: "table to its settings: enabled, public, rows, maxTtl" },
  {
    key: "tables",
    bodyKey: "tables",
    guard: isTableMap,
    expects: 'table to its after-hook columns ("safe" or "all"), restrictedColumns and primaryKey',
  },
  {
    key: "models",
    bodyKey: "models",
    guard: isModelMap,
    expects: "model name to its label, versions flag and fields (name, type, required)",
  },
  {
    key: "mcp_app",
    bodyKey: "mcp_app",
    guard: isMcpAppMap,
    expects: "empty (off) or the app MCP's entry: enabled, dynamic_registration, disabled_operations and models",
  },
  {
    key: "schedules",
    bodyKey: "schedules",
    guard: isScheduleMap,
    expects: "job name to its function, timeout and exactly one of every (seconds) and cron",
  },
  {
    key: "function_cors",
    bodyKey: "function_cors",
    guard: isFunctionCorsMap,
    expects: 'function name to "self" or { origins: [...] }',
  },
  {
    key: "integrations",
    bodyKey: "integrations",
    guard: isIntegrationMap,
    expects: "integration name to its definition: signIn, events, connection and erasure",
  },
  {
    key: "sources",
    bodyKey: "sources",
    guard: isSourceMap,
    expects: "table to the source of its rows: integration, id, columns, save, remove and map",
  },
  {
    key: "erasure",
    bodyKey: "erasure",
    guard: isErasureMap,
    expects: "table to its personal columns, and optionally its tenant and subject columns",
  },
  {
    key: "site_rebuild",
    bodyKey: "site_rebuild",
    guard: isSiteRebuildMap,
    expects: "table to its model, sites (all, or a list of names) and optional visibleAt column",
  },
  {
    key: "site_rebuild_target",
    bodyKey: "site_rebuild_target",
    guard: isSiteRebuildTargetMap,
    expects: "empty (no target), a github target (repo, token), a webhook target (url, secret), or a supatype target; secrets as { env } names",
  },
  {
    key: "webhooks",
    bodyKey: "webhooks",
    guard: isWebhookMap,
    expects: "table to webhook name to its model, events, url (string or { env }) and secret ({ env })",
  },
  {
    key: "emails",
    bodyKey: "emails",
    guard: isEmailMap,
    expects: "table to email name to its model, events, to ({ column } or { env }), details and optionally when",
  },
] as const satisfies readonly { key: keyof ManifestMaps; bodyKey: string; guard: Guard<unknown>; expects: string }[]

/** The key a deploy body sends a map under. */
export type DeployMapBodyKey = (typeof DEPLOY_MAPS)[number]["bodyKey"]

// One entry per registry body key: the type rejects a key the registry lacks and one it adds. Each map
// is read as unknown here and checked by its guard in `checkDeployMaps`.
const MAP_BODY_SHAPE: Record<DeployMapBodyKey, Optional<unknown>> = {
  map: optional(isUnknown),
  validators: optional(isUnknown),
  cache: optional(isUnknown),
  tables: optional(isUnknown),
  models: optional(isUnknown),
  mcp_app: optional(isUnknown),
  schedules: optional(isUnknown),
  function_cors: optional(isUnknown),
  integrations: optional(isUnknown),
  sources: optional(isUnknown),
  erasure: optional(isUnknown),
  site_rebuild: optional(isUnknown),
  site_rebuild_target: optional(isUnknown),
  webhooks: optional(isUnknown),
  emails: optional(isUnknown),
}

const HOOK_DEPLOY_BODY = {
  handlers: optional(isArrayOf(isShape({ name: isUnknown, source: isString, files: optional(isRecordOf(isString)) }))),
  ...MAP_BODY_SHAPE,
  keep: optional(isArrayOf(isString)),
} as const

/** A deploy body's maps, each checked and under its manifest key; the hook map is always there (empty when not sent). */
export type CheckedDeployMaps = { hooks: HookMap } & { [K in Exclude<keyof ManifestMaps, "hooks">]?: ManifestMaps[K] }

/**
 * Checks every map `body` carries against its guard. A map not sent is left out, to stay as the
 * manifest has it; the hook map is the exception, empty when not sent. A map that fails says which.
 */
export function checkDeployMaps(body: Readonly<Partial<Record<DeployMapBodyKey, unknown>>>): CheckedDeployMaps | { problem: string } {
  const maps: Partial<ManifestMaps> = {}
  for (const spec of DEPLOY_MAPS) {
    const sent = body[spec.bodyKey]
    if (sent === undefined) continue
    if (!keepChecked(maps, spec.key, spec.guard, sent)) return { problem: `${spec.bodyKey} must be ${spec.expects}` }
  }
  return { ...maps, hooks: maps.hooks ?? {} }
}

/** Stores `sent` under `key` when its guard accepts it, so the value is stored under the type its key has. */
function keepChecked<K extends keyof ManifestMaps>(
  maps: Partial<ManifestMaps>,
  key: K,
  guard: Guard<ManifestMaps[K]>,
  sent: unknown,
): boolean {
  if (!guard(sent)) return false
  maps[key] = sent
  return true
}

/**
 * `POST /projects/:ref/hooks/deploy`: `handlers`, each a name and its flattened source, the adapter
 * among them as {@link ADAPTER_NAME}, and for a hook of more than one file sent to a target that
 * takes them, `files`: every file of its directory by `/` path, as written; `map`, the hook map;
 * `validators`, `cache`, `tables`, `models`, `mcp_app`, `schedules`, `function_cors`, `integrations`, `sources` and
 * `erasure`, the manifest's other maps; and `keep`, the hooks the sender
 * could not deploy (they failed its checks), whose code on the target stays exactly as it is. The
 * maps are checked with {@link isHookMap}, {@link isCacheMap}, {@link isTableMap}, {@link isModelMap} and
 * {@link isScheduleMap} by the reader, which says which is wrong; the last three with
 * `isIntegrationMap`, `isSourceMap` and `isErasureMap` from `@supatype/types`.
 *
 * Each hook passes or fails on its own: a hook that fails keeps its last good version where it has
 * one, and a new one leaves the tables that map it refusing writes until it deploys. A write never
 * skips a hook.
 */
export const isHookDeployBody = isShape(HOOK_DEPLOY_BODY)
export type HookDeployBody = FromShape<typeof HOOK_DEPLOY_BODY>

const HOOK_DEPLOY_ANSWER = {
  handlers: isArrayOf(isString),
  tables: isArrayOf(isString),
  refused: optional(isArrayOf(isShape({ name: isString, reason: isString }))),
  kept: optional(isArrayOf(isString)),
  locked: optional(isArrayOf(isString)),
  restarted: optional(isBoolean),
  warning: optional(isString),
} as const

/**
 * The answer's `data` to a hooks deploy. `handlers`: the hooks deployed; `tables`: the tables the
 * hook map names. `refused`: hooks the target itself refused, each with why. Every hook not deployed,
 * whether the sender kept it (`keep`) or the target refused it, is in exactly one of `kept` (its
 * previous version stays and still runs) or `locked` (it had none: writes to the tables that map it
 * are refused until it deploys). `restarted` and `warning` are a self-hosted stack's, about its
 * worker. Cloud mirrors this shape (it cannot import this package).
 */
export const isHookDeployAnswer = isShape(HOOK_DEPLOY_ANSWER)
export type HookDeployAnswer = FromShape<typeof HOOK_DEPLOY_ANSWER>

/**
 * Sets each manifest key `maps` names to its map, removing the key when the map is empty; a key whose
 * map is undefined is left as it is. Removing rather than writing `{}` matters: the server tells "no
 * map" from "an empty map" when it decides whether the manifest predates the feature. True when the
 * manifest changed.
 */
export function applyManifestMaps(
  manifest: Record<string, unknown>,
  maps: { [K in keyof ManifestMaps]?: ManifestMaps[K] | undefined },
): boolean {
  let changed = false
  for (const [key, map] of Object.entries(maps)) {
    if (map === undefined) continue
    if (JSON.stringify(map) === JSON.stringify(manifest[key] ?? {})) continue
    if (Object.keys(map).length === 0) delete manifest[key]
    else manifest[key] = map
    changed = true
  }
  return changed
}

/** The generated adapter's name among the uploaded handlers; `_`-prefixed, so no worker routes to it. */
export const ADAPTER_NAME = "_supatype-hooks"

/** What a project's handler imports the adapter as, and what that import is flattened to. */
export const ADAPTER_IMPORT = "../_supatype/hooks.ts"
export const FLATTENED_ADAPTER_IMPORT = `./${ADAPTER_NAME}.ts`

/** A handler's source with its adapter import flattened, for a stack that serves handlers side by side. */
export function flattenHookSource(source: string): string {
  return source.split(ADAPTER_IMPORT).join(FLATTENED_ADAPTER_IMPORT)
}

/** A flattened handler's source put back into a project's layout (`<name>/index.ts`). */
export function unflattenHookSource(source: string): string {
  return source.split(FLATTENED_ADAPTER_IMPORT).join(ADAPTER_IMPORT)
}

/**
 * The feature a target lists in `GET /projects/:ref/schema/capabilities` (`data.features`) when its
 * hooks deploy takes `handlers[].files`, a hook of more than one file written as sent. A self-hosted
 * control plane lists it; one from before it, and Cloud, do not, and a CLI sends such a hook only
 * where it is listed.
 */
export const HOOK_FILES_FEATURE = "hook_files"

/**
 * The feature a target lists in its capabilities (`data.features`) when its hooks deploy takes
 * `keep` and deploys hook by hook (HookDeployAnswer: refused, kept, locked). A CLI deploys per hook
 * only where it is listed; anywhere else a failed hook means no hook is sent, and the hooks deployed
 * before stay as they were.
 */
export const HOOK_KEEP_FEATURE = "hook_keep"

/**
 * The feature a target lists in its capabilities (`data.features`) when it serves
 * `POST /projects/:ref/schema/migrate`, the SQL a push would apply, written and applied to nothing.
 * `push --dry-run` and `diff --sql` print a linked target's SQL only where it is listed.
 */
export const MIGRATE_SQL_FEATURE = "migrate_sql"
