/**
 * The maps a push sends beside the schema, read from the extracted schema alone: the hook map, the
 * validator map, the cache map, the tables' after-hook columns, the model summaries and the app MCP's
 * entry (the route manifest, `.supatype/manifest.json`). A local push writes them; a linked push, and
 * Cloud's compile, send them as the `POST /hooks/deploy` body's pieces.
 *
 * Kept free of the project's files on purpose: it is the part of the hooks code that Cloud runs too.
 */
import { keptName, isJsonObject, type ManifestHookEntry, type ManifestMaps } from "@supatype/shared"
import { astModels, objectAt } from "./ast-read.js"
import { hookTableColumns } from "./hook-columns.js"
import { manifestCache } from "./model-cache.js"
import { manifestErasure } from "./model-erasure.js"
import { manifestModels } from "./model-summary.js"
import { manifestMcpApp, pgSchemaOf } from "./mcp-app-manifest.js"
import { manifestSiteRebuild, manifestSiteRebuildTarget } from "./model-site.js"
import { manifestWebhooks } from "./model-webhooks.js"
import { manifestEmails } from "./model-emails.js"
import { manifestSources } from "./model-source.js"
import type { ManifestConfigInput } from "./mcp-app-settings.js"
import { manifestSchedules } from "./schedules-manifest.js"
import { manifestFunctionCors } from "./function-settings.js"

export interface DeclaredHook {
  model: string
  event: string
  function: string
}

/** Every hook declared across the schema, in a stable order for reporting. */
export function declaredHooks(ast: unknown): DeclaredHook[] {
  return modelFunctions(ast, "hooks")
    .flatMap(({ model, entries }) => entries.map((entry) => ({ model, event: entry.key, function: entry.function })))
    .sort((a, b) => `${a.model}.${a.event}`.localeCompare(`${b.model}.${b.event}`))
}

/** The table `model`'s writes land in, which hooks are typed and looked up by; undefined when unnamed. */
export function hookTableOf(ast: unknown, model: string): string | undefined {
  const found = modelFunctions(ast, "hooks").find((entry) => entry.model === model)
  return typeof found?.table === "string" ? found.table : undefined
}

/** One entry of a model's hook or validator map that names a function. */
interface FunctionEntry {
  /** The event (`beforeInsert`) or the field the entry is for. */
  key: string
  function: string
  value: Record<string, unknown>
}

/** A model's name and table, with the entries of one of its function maps. */
interface ModelFunctions {
  model: string
  table: unknown
  entries: FunctionEntry[]
}

/**
 * Per model, the entries of its `hooks` or `validate` map that name a function. Each step is
 * checked, so a malformed model or entry is skipped rather than throwing a TypeError out of
 * `supatype push`.
 */
function modelFunctions(ast: unknown, map: "hooks" | "validate"): ModelFunctions[] {
  const out: ModelFunctions[] = []
  for (const model of astModels(ast)) {
    const declared = objectAt(model, "annotations", "platform", map)
    if (declared === undefined) continue
    const entries: FunctionEntry[] = []
    for (const [key, value] of Object.entries(declared)) {
      if (!isJsonObject(value)) continue
      const fn = value["function"]
      if (typeof fn === "string" && fn.length > 0) entries.push({ key, function: fn, value })
    }
    const name = model["name"]
    // As Postgres keeps it: the worker looks hooks up by the table a write lands in.
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    out.push({ model: typeof name === "string" ? name : "?", table: typeof table === "string" ? keptName(table) : table, entries })
  }
  return out
}

/** Each table's entries as manifest entries, leaving out tables with no name or no entries. */
function manifestMap(
  ast: unknown,
  map: "hooks" | "validate",
  toEntry: (entry: FunctionEntry) => ManifestHookEntry,
): Record<string, Record<string, ManifestHookEntry>> {
  const out: Record<string, Record<string, ManifestHookEntry>> = {}
  for (const { table, entries } of modelFunctions(ast, map)) {
    if (typeof table !== "string" || table.length === 0 || entries.length === 0) continue
    out[table] = Object.fromEntries(entries.map((entry) => [entry.key, toEntry(entry)]))
  }
  return out
}

/** An entry's own `timeout`, or the default. */
function timeoutOf(entry: FunctionEntry): number {
  const timeout = entry.value["timeout"]
  return typeof timeout === "number" ? timeout : DEFAULT_HOOK_TIMEOUT_MS
}

/**
 * The manifest's maps for `ast`: what a local push writes and a linked push sends. `tables` holds
 * each hooked table's after-hook columns and key, beside `hooks` rather than inside it, because a
 * released server reads every key of a `hooks` table entry as an event. `models` summarises every
 * model for the project MCP service (model-summary.ts). `mcp_app` is what the app MCP exposes, from
 * the config's `mcp.app` and the models' `mcp` blocks, and is empty (so the key is removed) when off.
 * `schedules` is the config's timed jobs, empty (so the key is removed) when it has none.
 * `function_cors` is each function's own CORS from `functions.settings`, empty when none sets one.
 * `integrations` are not part of the schema: a caller that has compiled the project's definitions
 * passes them and the result carries the key; without them the key is absent.
 */
export function manifestMaps(ast: unknown, config: ManifestConfigInput, integrations?: ManifestMaps["integrations"]): ManifestMaps {
  return {
    ...(integrations !== undefined && { integrations }),
    hooks: manifestHooks(ast),
    validators: manifestValidators(ast),
    cache: manifestCache(ast),
    tables: hookTableColumns(ast),
    models: manifestModels(ast, pgSchemaOf(config)),
    mcp_app: manifestMcpApp(ast, config),
    sources: manifestSources(ast),
    erasure: manifestErasure(ast),
    schedules: manifestSchedules(config),
    function_cors: manifestFunctionCors(config),
    site_rebuild: manifestSiteRebuild(ast),
    site_rebuild_target: manifestSiteRebuildTarget(config),
    webhooks: manifestWebhooks(ast),
    emails: manifestEmails(ast),
  }
}

/**
 * The hook map for `.supatype/manifest.json`, keyed by **table name**, because that is what the
 * server matches a request path against, not the model name.
 *
 * Defaults are resolved here rather than in the server: one place decides that a `before*` hook
 * rejects when it cannot be reached and an `after*` hook only logs, so the two implementations
 * cannot disagree about the safe direction.
 */
export function manifestHooks(ast: unknown): Record<string, Record<string, ManifestHookEntry>> {
  return manifestMap(ast, "hooks", (entry) => {
    const declared = entry.value["onUnavailable"]
    const onUnavailable =
      declared === "reject" || declared === "log" ? declared : entry.key.startsWith("before") ? "reject" : "log"
    const rowsPerCall = entry.value["rowsPerCall"]
    return {
      function: entry.function,
      timeout: timeoutOf(entry),
      onUnavailable,
      ...(typeof rowsPerCall === "number" && { rowsPerCall }),
      // The server waits unless told not to, so only `false` is written.
      ...(entry.value["waitForLargeSaves"] === false && { waitForLargeSaves: false }),
    }
  })
}


/** One declared per-field validator. `event` is the field it checks, so reporting reads uniformly. */
export interface DeclaredValidator {
  model: string
  field: string
  function: string
  /** The table the model's writes land in, which the validator is typed by; undefined when unnamed. */
  table: string | undefined
}

/** Every per-field validator declared across the schema, in a stable order for reporting. */
export function declaredValidators(ast: unknown): DeclaredValidator[] {
  return modelFunctions(ast, "validate")
    .flatMap(({ model, table, entries }) =>
      entries.map((entry) => ({ model, field: entry.key, function: entry.function, table: typeof table === "string" ? table : undefined })),
    )
    .sort((a, b) => `${a.model}.${a.field}`.localeCompare(`${b.model}.${b.field}`))
}

/**
 * The validator map for `.supatype/manifest.json`, keyed by **table** then **column**.
 *
 * `onUnavailable` is written explicitly as `reject` rather than left to the server's default. The
 * server does default that way, but its policy matches exact event names, and a validator that
 * silently accepted a value because a new event name was missing from a switch is precisely the
 * failure found when that path was built. Saying it here means neither side has to be right alone.
 */
export function manifestValidators(ast: unknown): Record<string, Record<string, ManifestHookEntry>> {
  return manifestMap(ast, "validate", (entry) => ({
    function: entry.function,
    timeout: timeoutOf(entry),
    onUnavailable: "reject",
  }))
}

/** Well below the 10s edge-function ceiling, so a hung hook fails fast instead of holding a slot. */
export const DEFAULT_HOOK_TIMEOUT_MS = 2000

/** The functions the hook and validator maps name, each once, sorted: the handlers a deploy has to carry. */
export function declaredHandlerNames(ast: unknown): string[] {
  const named = [...declaredHooks(ast), ...declaredValidators(ast)].map((entry) => entry.function)
  return [...new Set(named)].sort()
}

/**
 * The maps of a `POST /hooks/deploy` body, under the names the route reads (`map` is the hook map).
 * The body's handler sources are not here: they come from the project's files, or from what Cloud stores.
 */
export interface HookDeployMaps {
  map: ManifestMaps["hooks"]
  validators: ManifestMaps["validators"]
  cache: ManifestMaps["cache"]
  tables: ManifestMaps["tables"]
  models: ManifestMaps["models"]
  mcp_app: ManifestMaps["mcp_app"]
  schedules: ManifestMaps["schedules"]
  /** Each function's own CORS, from `functions.settings`. Empty clears the target's. */
  function_cors: ManifestMaps["function_cors"]
  /** Each synced model's source, by table. Empty when no model declares one, which clears the target's. */
  sources: ManifestMaps["sources"]
  /** Each model's erasure columns, by table. Empty when none declares them. */
  erasure: ManifestMaps["erasure"]
  /** The models that rebuild the static sites, by table. Empty when none declares `site`. */
  site_rebuild: ManifestMaps["site_rebuild"]
  /** Where a rebuild goes, from the config. Empty when the config has none, which clears the target's. */
  site_rebuild_target: ManifestMaps["site_rebuild_target"]
  /** Schema-declared outbound webhooks, by table then webhook name. Empty clears the target's. */
  webhooks: NonNullable<ManifestMaps["webhooks"]>
  /** Declared emails, by table then email name. Empty clears the target's. */
  emails: NonNullable<ManifestMaps["emails"]>
  /** The integration definitions, by name. Present only when `maps` carried them. */
  integrations?: ManifestMaps["integrations"]
}

/** The deploy body's maps for `ast`; `config` supplies `mcp.app`, absent means the app MCP is off. */
export function hookDeployMaps(ast: unknown, config: ManifestConfigInput = {}): HookDeployMaps {
  return deployMapsOf(manifestMaps(ast, config))
}

/** The deploy body's maps for maps already read, so a caller that holds them does not read the schema again. */
export function deployMapsOf(maps: ManifestMaps): HookDeployMaps {
  return {
    ...(maps.integrations !== undefined && { integrations: maps.integrations }),
    map: maps.hooks,
    validators: maps.validators,
    cache: maps.cache,
    tables: maps.tables,
    models: maps.models,
    mcp_app: maps.mcp_app,
    schedules: maps.schedules,
    function_cors: maps.function_cors,
    sources: maps.sources,
    erasure: maps.erasure,
    site_rebuild: maps.site_rebuild,
    site_rebuild_target: maps.site_rebuild_target,
    webhooks: maps.webhooks ?? {},
    emails: maps.emails ?? {},
  }
}

/** The deploy body's schema-derived pieces: its maps, and the handler names they reference. */
export interface HookDeployPieces extends HookDeployMaps {
  handlerNames: string[]
}

export function hookDeployPieces(ast: unknown, config: ManifestConfigInput = {}): HookDeployPieces {
  return { ...hookDeployMaps(ast, config), handlerNames: declaredHandlerNames(ast) }
}
