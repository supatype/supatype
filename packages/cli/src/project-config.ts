import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { readComposeEnvInt, readDotEnvFiles, shellEnvInt } from "./env-file.js"
import { DEV_DB_PORT_ENV } from "./db-port.js"
import { isJsonObject } from "@supatype/shared"
import { STUDIO_ROLES } from "./studio-roles.js"
import {
  isProjectConfig,
  validateProjectConfig as validateConfig,
} from "@supatype/schema-extract/project-config-validate"
import type { SupatypeProjectConfig } from "@supatype/schema-extract/project-config-types"
import { featureServiceRoles } from "./feature-grants.js"
import { warn } from "./ui/messages.js"

export type { RealtimeConfig, SupatypeProjectConfig } from "@supatype/schema-extract/project-config-types"
export { isCorsOriginEntry } from "@supatype/schema-extract/project-config-validate"

/** Check a config object as the CLI loads it: what it warns about it prints. */
export function validateProjectConfig(raw: unknown, filename: string): SupatypeProjectConfig {
  return validateConfig(raw, filename, warn)
}

// ---------------------------------------------------------------------------
// Merge + validate
// ---------------------------------------------------------------------------


type ConfigKey = keyof SupatypeProjectConfig

/** Part of a section: a local config sets the fields it changes, at any depth. */
type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [F in keyof T]?: DeepPartial<T[F]> } : T

/** A local config (`supatype.local.config.ts`): any section, and within it any of its fields. */
export type ProjectConfigOverride = { [K in ConfigKey]?: DeepPartial<SupatypeProjectConfig[K]> }

/**
 * One section merged. Sections are read here as the objects they are at runtime; the merged config
 * is checked as a whole afterwards (`isProjectConfig`, then `validateProjectConfig` by the caller).
 */
type MergeFn = (base: unknown, override: unknown) => unknown

/** A value the local config replaces whole (a string, a choice). */
function replace(base: unknown, override: unknown): unknown {
  return override ?? base
}

/** The value's own fields, or none when it is not an object. */
function fieldsOf(value: unknown): Record<string, unknown> {
  return isJsonObject(value) ? value : {}
}

/** A section merged a field at a time, the local config's fields winning. */
function shallow(base: unknown, override: unknown): Record<string, unknown> {
  return { ...fieldsOf(base), ...fieldsOf(override) }
}

/** A section merged a field at a time, with its `field` (itself a section) merged the same way. */
function nested(field: string): MergeFn {
  return (base, override) => {
    const merged = shallow(base, override)
    const b = fieldsOf(base)[field]
    const o = fieldsOf(override)[field]
    if (b === undefined && o === undefined) return merged
    return { ...merged, [field]: shallow(b, o) }
  }
}

/**
 * `auth` from the local config on top of the base, a provider at a time, so a local file can swap one
 * provider's client id for a development OAuth app without restating the others.
 */
function mergeAuth(base: unknown, override: unknown): unknown {
  const baseProviders = fieldsOf(fieldsOf(base)["providers"])
  const overrideProviders = fieldsOf(fieldsOf(override)["providers"])
  const names = new Set([...Object.keys(baseProviders), ...Object.keys(overrideProviders)])
  const merged = shallow(base, override)
  if (names.size === 0) return merged
  const providers = Object.fromEntries(
    [...names].map((name) => [name, shallow(baseProviders[name], overrideProviders[name])]),
  )
  return { ...merged, providers }
}

/**
 * How each top-level key is merged. Typed over every key of the config, so a key added to
 * `SupatypeProjectConfig` does not compile until it is given a rule here: the fixed list this
 * replaced dropped `cache`, `api` and `publishing` from a local config without a word.
 */
const MERGE_RULES: { [K in ConfigKey]: MergeFn } = {
  provider: replace,
  supatype: shallow,
  project: shallow,
  database: shallow,
  server: shallow,
  api: shallow,
  site: shallow,
  cache: shallow,
  app: shallow,
  versions: shallow,
  overrides: shallow,
  email: nested("smtp"),
  auth: mergeAuth,
  storage: shallow,
  schema: shallow,
  publishing: nested("preview"),
  functions: shallow,
  output: shallow,
  build: shallow,
  environments: nested("branchDefaults"),
  connection: replace,
  admin: shallow,
  studio: nested("auth"),
  realtime: shallow,
  services: shallow,
  mcp: nested("app"),
  schedules: shallow,
  integrations: shallow,
}

/**
 * Merge each top-level section from `override` on top of `base`.
 * Within each section, override values win. New optional sections in override are added, and a key
 * with no rule (one a config sets that the type does not know) is kept, the override winning.
 *
 * `override` is a typed local config, or one as loaded from its file; the caller validates the
 * result either way, since the merge can bring together settings each file was valid without.
 */
export function mergeProjectConfig(
  base: SupatypeProjectConfig,
  override: ProjectConfigOverride | Readonly<Record<string, unknown>>,
): SupatypeProjectConfig {
  const baseFields: Record<string, unknown> = { ...base }
  const overrideFields: Record<string, unknown> = { ...override }
  const merged: Record<string, unknown> = { ...baseFields, ...overrideFields }
  for (const [key, rule] of Object.entries(MERGE_RULES)) {
    if (baseFields[key] === undefined && overrideFields[key] === undefined) delete merged[key]
    else merged[key] = rule(baseFields[key], overrideFields[key])
  }
  if (!isProjectConfig(merged)) throw new Error("The merged config lost a section the base config had")
  return merged
}

/**
 * What the server is told about `server.public_env`: `SUPATYPE_PUBLIC_ENV=false` when it is turned
 * off, nothing otherwise, so the server's own default (on) applies. Compose and native dev both
 * render it from here.
 */
export function publicEnvServerEnv(cfg: SupatypeProjectConfig): Record<string, string> {
  return cfg.server.public_env === false ? { SUPATYPE_PUBLIC_ENV: "false" } : {}
}


/** Schema entry path (with fallback). */
export function schemaPathFromProject(cfg: SupatypeProjectConfig, cwd: string): string {
  return resolve(projectRootFromConfig(cfg, cwd), cfg.schema?.path ?? "schema/index.ts")
}

/** Resolve project root for schema/functions defaults. */
export function projectRootFromConfig(cfg: SupatypeProjectConfig, cwd: string): string {
  return resolve(cwd, cfg.supatype?.root ?? ".")
}

/** Candidate functions directories in lookup order. */
export function functionsPathCandidatesFromProject(cfg: SupatypeProjectConfig, cwd: string): string[] {
  const root = projectRootFromConfig(cfg, cwd)
  if (cfg.functions?.path) {
    return [resolve(root, cfg.functions.path)]
  }
  // Prefer modern default, but keep legacy fallback for compatibility.
  return [resolve(root, "functions"), resolve(root, "supatype/functions")]
}

/**
 * Directory holding **model hooks**, procedural handlers the API calls around a write.
 *
 * Separate from `functions/` because the two have different trust models: a function is a public
 * endpoint anyone with the anon key may invoke, while a hook is only ever called by the server. One
 * worker serves both, and the gateway refuses the hook namespace from outside, so keeping them in
 * separate directories is what makes that boundary structural rather than a list to maintain.
 */
export function hooksPathFromProject(cfg: SupatypeProjectConfig, cwd: string): string {
  const root = projectRootFromConfig(cfg, cwd)
  return resolve(root, "hooks")
}

/** Preferred default functions path (used when creating new functions). */
export function preferredFunctionsPathFromProject(cfg: SupatypeProjectConfig, cwd: string): string {
  const candidates = functionsPathCandidatesFromProject(cfg, cwd)
  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return candidates[0] ?? resolve(projectRootFromConfig(cfg, cwd), "functions")
}

/**
 * Derive the supatype-server base URL from the project config.
 * Returns undefined if the mode is "managed" (cloud controls the URL).
 *
 * A docker dev project answers on its own Kong port, as compose binds it. This used to return the
 * default port 18473 for every docker project, which is another project's gateway on a machine
 * running two (A3-N4, A4-N2); with no port recorded there is no address to give.
 */
export function serverBaseUrl(cfg: SupatypeProjectConfig, cwd: string = process.cwd()): string | undefined {
  const port = nativeServerPort(cfg)
  switch (cfg.server.mode) {
    case "dev":
    case "standalone":
      if (cfg.server.mode === "dev" && resolveRuntimeProvider(cfg) === "docker") {
        const kongPort = readComposeEnvInt(cwd, "SUPATYPE_KONG_PORT")
        return kongPort === null ? undefined : `http://localhost:${kongPort}`
      }
      return cfg.server.domain
        ? `https://${cfg.server.domain}`
        : `http://localhost:${port}`
    case "managed":
      return undefined
  }
}

/**
 * True when `supatype self-host compose` should render Kong ACME TLS (Let's Encrypt).
 * Gated on a real self-host render (not `supatype dev`), standalone mode, a non-empty
 * domain, an ACME contact email, and `tls.provider !== "none"`.
 */
export function selfHostTlsEnabled(
  cfg: SupatypeProjectConfig,
  devLocal = false,
): boolean {
  if (devLocal) return false
  if (cfg.server.mode !== "standalone") return false
  const domain = cfg.server.domain?.trim()
  if (!domain) return false
  const tls = cfg.server.tls
  if (!tls || tls.provider === "none") return false
  return Boolean(tls.email?.trim())
}

/**
 * Resolved runtime provider (`config.provider` ?? `database.provider` ?? docker).
 *
 * Docker is the default: `init` scaffolds `provider: "docker"`, and a config with no provider line
 * runs the same stack. Native is opt-in with `provider: "native"`.
 */
export function resolveRuntimeProvider(cfg: SupatypeProjectConfig): "native" | "docker" {
  return cfg.provider ?? cfg.database.provider ?? "docker"
}

/**
 * Routes entitled to the service-role key, as the worker's env expects them.
 *
 * Resolved here rather than in the compose template so there is one definition of the format. The
 * config's own list, and the functions an installed feature package vouches for (feature-grants.ts).
 *
 * This does **not** check that the names in the config exist. An earlier
 * version of this comment claimed a typo was "visible in one place rather than silently granting
 * nothing", which was false: nothing read the list except the two callers that turn it into an env var.
 * `checkServiceRoleRoutes` in `service-role-check.ts` is what actually resolves the names, and `push`
 * refuses on it.
 */
export function serviceRoleRoutes(cfg: SupatypeProjectConfig, cwd: string): string[] {
  const declared = (cfg.functions?.serviceRole ?? []).map((entry) => entry.trim()).filter((entry) => entry.length > 0)
  const granted = featureServiceRoles(schemaPathFromProject(cfg, cwd), preferredFunctionsPathFromProject(cfg, cwd))
  return [...new Set([...declared, ...granted])].sort()
}

/** Kong gateway port when `provider: docker` (self-host compose dev). */
export const COMPOSE_DEV_KONG_PORT = 18473

/** Vite's build output, the directory a Vite-built app is served from unless it names another. */
export const VITE_BUILD_DIR = "./dist"

/** A static app's directory when none is named: Vite's build output for a Vite app, else ./public. */
export function defaultAppStaticDir(viteBuilt: boolean): string {
  return viteBuilt ? VITE_BUILD_DIR : "./public"
}

/**
 * The local Postgres DSN derived from project name (dev default).
 *
 * `password` is the superuser's, `.env`'s POSTGRES_PASSWORD (`devPostgresPassword`). The native
 * cluster checks it, so the `postgres` default only reaches a cluster still set up that way.
 */
export function localDSN(cfg: SupatypeProjectConfig, password = "postgres", cwd: string = process.cwd()): string {
  return nativeDatabaseUrl(cfg.project.name, password, nativeDbPort(cfg, cwd))
}

/** The URL of native Postgres's database `name` on `port`, as its superuser. */
export function nativeDatabaseUrl(name: string, password: string, port: number): string {
  return `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${port}/${name}?sslmode=disable`
}

/** Where native Postgres listens when nothing moves it. */
export const NATIVE_DB_PORT = 5432

/**
 * Where supatype-server listens when `server.port` does not move it. In Supatype's own range, below
 * the gateway's {@link COMPOSE_DEV_KONG_PORT}, from which `dev` walks upward for each further
 * project. It was 54321, Supabase's port, which a Supabase user already holds (decision D4).
 */
export const NATIVE_SERVER_PORT = 18471

/** Where `supatype functions serve` listens without `--port`, beside the native server (D4). */
export const FUNCTIONS_SERVE_PORT = 18472

/** The port supatype-server listens on: `server.port`, else {@link NATIVE_SERVER_PORT}. */
export function nativeServerPort(cfg: SupatypeProjectConfig): number {
  return cfg.server.port ?? NATIVE_SERVER_PORT
}

/** Where native realtime listens when nothing moves it. */
export const NATIVE_REALTIME_PORT = 4000

/** The environment key that moves native realtime, read like the Docker provider's port keys. */
export const REALTIME_PORT_ENV = "SUPATYPE_REALTIME_PORT"

/**
 * The port native Postgres listens on: `SUPATYPE_DEV_DB_PORT` (exported, then `.env`), then
 * `database.port`, then 5432.
 *
 * The same key as the Docker provider's dev Postgres, because it means the same thing: the port
 * on this machine where the project's dev database answers. It used to be fixed at 5432, so native
 * dev could not run beside any other Postgres.
 */
export function nativeDbPort(cfg: SupatypeProjectConfig, cwd: string = process.cwd()): number {
  return readComposeEnvInt(cwd, DEV_DB_PORT_ENV) ?? cfg.database?.port ?? NATIVE_DB_PORT
}

/** The folder Supatype keeps each project's own under, by name. Read at each call, so a test can point it elsewhere. */
export function supatypeProjectsRoot(): string {
  return join(homedir(), ".supatype", "projects")
}

/** Where native dev keeps a project's Postgres data, logs, pid files and local storage. */
export function nativeStateRoot(cfg: SupatypeProjectConfig): string {
  return join(supatypeProjectsRoot(), cfg.project.name)
}

/** The native Postgres data directory: `database.data_dir`, or the one in the state directory. */
export function nativeDataDir(cfg: SupatypeProjectConfig): string {
  return cfg.database.data_dir ?? join(nativeStateRoot(cfg), "data")
}

/** The port native realtime listens on: `SUPATYPE_REALTIME_PORT`, then `server.realtimePort`, then 4000. */
export function nativeRealtimePort(cfg: SupatypeProjectConfig, cwd: string = process.cwd()): number {
  return readComposeEnvInt(cwd, REALTIME_PORT_ENV) ?? cfg.server?.realtimePort ?? NATIVE_REALTIME_PORT
}

/** Where the native server starts Deno for functions when nothing moves it: the server's default. */
export const NATIVE_DENO_PORT = 8001

/** The environment key the server reads the Deno port from. */
export const DENO_PORT_ENV = "SUPATYPE_DENO_PORT"

/**
 * The port native dev's Deno listens on: `SUPATYPE_DENO_PORT` exported, then from `.env` and
 * `.env.local` (the files native dev builds the server's environment from), then 8001. A value
 * that is not a port, blank included, is passed over.
 */
export function nativeDenoPort(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): number {
  return shellEnvInt(DENO_PORT_ENV, env) ?? shellEnvInt(DENO_PORT_ENV, readDotEnvFiles(cwd)) ?? NATIVE_DENO_PORT
}

/** Where native dev's storage service listens when nothing moves it: beside Deno's 8001. */
export const NATIVE_STORAGE_PORT = 8002

/** The environment key native dev reads the storage service's port from. */
export const STORAGE_PORT_ENV = "SUPATYPE_STORAGE_PORT"

/**
 * The port native dev's storage service listens on: `SUPATYPE_STORAGE_PORT` exported, then from
 * `.env` and `.env.local`, then 8002, as for Deno's.
 */
export function nativeStoragePort(cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): number {
  return shellEnvInt(STORAGE_PORT_ENV, env) ?? shellEnvInt(STORAGE_PORT_ENV, readDotEnvFiles(cwd)) ?? NATIVE_STORAGE_PORT
}

/**
 * Resolve the database connection string.
 * Prefers optional `connection` in config, then `DATABASE_URL` env, then a local default DSN with
 * `localPassword` as the superuser's password, on the native port `cwd`'s `.env` names.
 */
export function connectionString(
  cfg: SupatypeProjectConfig,
  localPassword?: string,
  cwd: string = process.cwd(),
): string {
  return externalDatabaseUrl(cfg) ?? cfg.connection ?? process.env["DATABASE_URL"] ?? localDSN(cfg, localPassword, cwd)
}

/** True when the project points at a Postgres it does not manage. */
export function usesExternalDatabase(cfg: SupatypeProjectConfig): boolean {
  return externalDatabaseUrl(cfg) !== undefined
}

/**
 * The external Postgres URL, or undefined for a managed one.
 *
 * Ahead of `connection` and `DATABASE_URL` in [`connectionString`] on purpose: a stated external
 * database is the whole stack's database, and a CLI command that pushed somewhere else while the
 * services read from here would look exactly like data loss.
 */
export function externalDatabaseUrl(cfg: SupatypeProjectConfig): string | undefined {
  const url = cfg.database.external?.url?.trim()
  return url && url.length > 0 ? url : undefined
}

/**
 * Whether realtime should run.
 *
 * `false` only when stated. An external database that cannot support logical replication is detected
 * rather than declared: the capability record is what Studio and `doctor` read, so an operator who
 * has not thought about it gets a truthful answer instead of a silent default.
 */
export function realtimeEnabled(cfg: SupatypeProjectConfig): boolean {
  return cfg.database.external?.realtime ?? true
}

/** The Postgres schema Supatype manages. */
export function pgSchema(cfg: SupatypeProjectConfig): string {
  const declared = cfg.schema?.pg_schema?.trim()
  return declared && declared.length > 0 ? declared : "public"
}

/**
 * Schemas the stack exposes for its own sake, beyond the one Supatype manages.
 *
 * Dev used to omit `auth` while self-host exposed it, so the same request could work against a
 * self-hosted stack and 404 locally. One list for both.
 */
export const STACK_API_SCHEMAS = ["supatype", "graphql_public", "auth"] as const

/**
 * The schema holding generated draft views, one per versioned model.
 *
 * Its own schema rather than a suffix on the table name, so a draft has the same table name and the
 * same row type as what it is a draft of, and a client reaches it by switching profile.
 */
export const DRAFT_SCHEMA = "draft"

/**
 * The schema holding a project's generated topic functions (`topics.publish`, `claim`, `read`,
 * `commit`, `release`). Exposed over REST only when the schema declares a topic; the queue tables
 * beside them get no API grants, so exposing the schema serves the functions and nothing else.
 */
export const TOPICS_SCHEMA = "topics"

/**
 * The schema holding a project's generated queue functions (`queues.send`, `receive`, `settle`,
 * `release` and the service role's). Exposed over REST only when the schema declares a queue; its
 * tables get no API grants.
 */
export const QUEUES_SCHEMA = "queues"

/** What shapes the exposed-schema list, beyond the config itself. */
export type ApiSchemaOptions = {
  /** How field rules will be enforced here. `views` moves the managed schema off the list. */
  tier?: "none" | "extension" | "views" | undefined
  /** True when any model declares `versions`, which is what puts the `draft` schema on the list. */
  drafts?: boolean | undefined
  /** True when the schema declares any topic, which is what puts the `topics` schema on the list. */
  topics?: boolean | undefined
  /** True when the schema declares any queue, which is what puts the `queues` schema on the list. */
  queues?: boolean | undefined
}

/**
 * Schemas to expose over REST, as `PGRST_DB_SCHEMA` wants them.
 *
 * The managed schema first, then what the stack needs for itself. Derived rather than hardcoded
 * because the literal version silently ignored `pg_schema`: the engine would migrate into `app`
 * while PostgREST kept serving `public`, so every request answered `PGRST106` and nothing in the
 * output mentioned the setting that caused it.
 *
 * `api_schemas` replaces the whole list when stated, including the stack schemas, so dropping
 * `supatype` from it is a supported way to stop exposing Studio's views. That holds for `draft` too:
 * an explicit list has to name it, and `db check` reports a project whose models declare `versions`
 * against a list that does not. Order is preserved and duplicates removed: PostgREST serves the first
 * entry as the default profile, so the managed schema has to lead.
 */
export function apiSchemas(cfg: SupatypeProjectConfig, options?: ApiSchemaOptions): string[] {
  const explicit = cfg.schema?.api_schemas
  // Tier-2 field masking serves from `api`, and the managed schema must come **off** the list: a
  // client picks its schema per request with `Accept-Profile`, so leaving it exposed would let any
  // caller read the unmasked table and make the mask opt-out. The API roles hold no privileges there
  // under tier 2 either, so exposing it would only produce denials.
  const managed = options?.tier === "views" ? "api" : pgSchema(cfg)
  // `draft` sits behind the managed schema and never in front of it: the first entry is the default
  // profile, and a client that named no profile reading drafts by default would invert the feature.
  const derived = [
    managed,
    ...(options?.drafts === true ? [DRAFT_SCHEMA] : []),
    ...(options?.topics === true ? [TOPICS_SCHEMA] : []),
    ...(options?.queues === true ? [QUEUES_SCHEMA] : []),
    ...STACK_API_SCHEMAS,
  ]
  const list = explicit && explicit.length > 0 ? explicit : derived

  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of list) {
    const name = raw.trim()
    if (name.length === 0 || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
}

/** `PGRST_DB_SCHEMA` value: comma-separated, in order. */
export function apiSchemaList(cfg: SupatypeProjectConfig, options?: ApiSchemaOptions): string {
  return apiSchemas(cfg, options).join(", ")
}

/**
 * `PGRST_DB_EXTRA_SEARCH_PATH` value, which is also the search path pg_graphql reflects.
 *
 * Under tier 2 that is `api`, so GraphQL serves the masked views and never the base tables: with
 * `public` there it reflected tables the API roles hold no privileges on, which left end users no
 * model at all and gave service_role the unmasked rows (F64). Every other tier keeps `public`.
 * Unqualified names in column defaults (`uuid_generate_v4()`) resolve through `extensions` either way.
 */
export function postgrestSearchPath(options?: ApiSchemaOptions): string {
  return options?.tier === "views" ? "api,extensions" : "public,extensions"
}

/** The schema half of PostgREST's environment, both values decided by the same tier. */
export function postgrestSchemaEnv(
  cfg: SupatypeProjectConfig,
  options?: ApiSchemaOptions,
): { PGRST_DB_SCHEMA: string; PGRST_DB_EXTRA_SEARCH_PATH: string } {
  return {
    PGRST_DB_SCHEMA: apiSchemaList(cfg, options),
    PGRST_DB_EXTRA_SEARCH_PATH: postgrestSearchPath(options),
  }
}

/**
 * Studio roles that see every draft, beyond each record's own creator.
 *
 * Every role that writes, which is to say anyone with Studio write access; a `viewer` writes nothing
 * and sees drafts only when the project names them. It was narrower, `admin` and
 * `developer` only, and that put two decisions in conflict: whoever may **update** a record may
 * draft and publish it, so an `editor` could edit a record whose pending draft they could not see,
 * and their save would be built on the live row and silently discard a colleague's work. Two editors
 * on one post is the ordinary editorial case, not an exotic one. Seeing and acting line up instead.
 *
 * The creator is not in this list and cannot be removed from it: they wrote the draft, and a system
 * where you cannot read back what you just saved is broken rather than secure. An empty configured
 * list is honoured and means creators only, which is why this cannot fall back on emptiness.
 *
 * `anon` is not a Studio role and can never be here. A draft readable without credentials would make
 * publishing mean nothing.
 */
export const DEFAULT_DRAFT_VISIBILITY = ["admin", "developer", "editor"] as const

/** Studio roles a Supatype project understands, most privileged first (`studio-roles.ts`). */
export { STUDIO_ROLES }

/**
 * The configured draft-visibility roles, or the default when the project states none.
 *
 * An unknown role name is dropped rather than passed through to a policy, where it would be a role
 * nothing can ever hold: a typo would then read as a working setting that silently grants nobody.
 */
export function draftVisibilityRoles(cfg: SupatypeProjectConfig): string[] {
  const declared = cfg.publishing?.draft_visibility
  if (declared === undefined) return [...DEFAULT_DRAFT_VISIBILITY]
  const known = new Set<string>(STUDIO_ROLES)
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of declared) {
    const role = raw.trim().toLowerCase()
    if (!known.has(role) || seen.has(role)) continue
    seen.add(role)
    out.push(role)
  }
  return out
}

/** Bounds on a minted preview link, in seconds. */
export type PreviewLimits = {
  defaultTtl: number
  maxRecordTtl: number
  maxProjectTtl: number
  allowProjectScope: boolean
}

export const PREVIEW_DEFAULTS: PreviewLimits = {
  defaultTtl: 900,
  maxRecordTtl: 604800,
  maxProjectTtl: 86400,
  allowProjectScope: true,
}

/**
 * The project's preview-link bounds, defaults filled in.
 *
 * A stated value is clamped to at least a second and, for the default lifetime, to no more than the
 * ceiling it would be issued against: a `default_ttl` above `max_record_ttl` would otherwise mint
 * links that the same config refuses to honour.
 */
export function previewLimits(cfg: SupatypeProjectConfig): PreviewLimits {
  const declared = cfg.publishing?.preview
  const positive = (value: number | undefined, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback

  const maxRecordTtl = positive(declared?.max_record_ttl, PREVIEW_DEFAULTS.maxRecordTtl)
  const maxProjectTtl = positive(declared?.max_project_ttl, PREVIEW_DEFAULTS.maxProjectTtl)
  return {
    defaultTtl: Math.min(
      positive(declared?.default_ttl, PREVIEW_DEFAULTS.defaultTtl),
      Math.max(maxRecordTtl, maxProjectTtl),
    ),
    maxRecordTtl,
    maxProjectTtl,
    allowProjectScope: declared?.allow_project_scope ?? PREVIEW_DEFAULTS.allowProjectScope,
  }
}
