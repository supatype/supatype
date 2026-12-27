/**
 * Where a config object becomes a `SupatypeProjectConfig`: every check the CLI runs when it loads
 * `supatype.config.ts`, shared with the Cloud compile image so both refuse the same configs. Nothing
 * here reads the environment or the disk. A warning goes to the `warn` it is handed, so the CLI
 * prints it and the compile image drops it.
 */
import { isJsonObject, isString } from "@supatype/shared"
import { objectAt } from "./ast-read.js"
import type { SupatypeProjectConfig } from "./project-config-types.js"
import { validateAuthProviders } from "./auth-providers-config.js"
import { validateAuthSso } from "./saml-config-validate.js"
import { validateAuthEmail } from "./auth-email-validate.js"
import { validateAuthConfigFields } from "./auth-config-validate.js"
import { validatePublishingConfig, validateSiteConfig } from "./environment-settings.js"
import { validateStudioAuth } from "./studio-auth-config.js"
import { validateBuildPublicEnv } from "./build-public-env-validate.js"
import { validatePlatformSettings } from "./platform-settings.js"
import { validateMcpApp } from "./mcp-app-config.js"
import { validateSchedules } from "./schedules-config.js"
import { validateSiteRebuild } from "./site-rebuild-config.js"
import { validateIntegrationsConfig } from "./integrations-config.js"
import { ignoreWarning, type ConfigWarn } from "./config-warn.js"

/**
 * Where a config object becomes a `SupatypeProjectConfig`, the one check this module cannot make in
 * full. The sections every command reads (`project.name`, `database`, `server`, `app`) are checked
 * here, and the validators below check the sections they own; the remaining fields are the config
 * author's, typed by `defineConfig` against this same interface, and read where they are used.
 */
export function isProjectConfig(value: unknown): value is SupatypeProjectConfig {
  return (
    isJsonObject(value) &&
    typeof objectAt(value, "project")?.["name"] === "string" &&
    Boolean(value["database"]) &&
    Boolean(value["server"]) &&
    Boolean(value["app"])
  )
}

export function validateProjectConfig(raw: unknown, filename: string, warn: ConfigWarn = ignoreWarning): SupatypeProjectConfig {
  if (!isJsonObject(raw)) {
    throw new Error(`${filename}: expected a config object at the root`)
  }

  const cfg = raw

  if (typeof objectAt(cfg, "project")?.["name"] !== "string") {
    throw new Error(`${filename}: project.name is required`)
  }
  if (!cfg["database"]) {
    throw new Error(`${filename}: database section is required`)
  }
  if (!cfg["server"]) {
    throw new Error(`${filename}: server section is required`)
  }
  if (!cfg["app"]) {
    throw new Error(`${filename}: app section is required`)
  }

  validateExternalDatabase(cfg, filename)
  validateCache(cfg, filename)
  validateSchemaNames(cfg, filename)
  validateAuthProviders(cfg, filename)
  validateAuthSso(cfg, filename)
  validateAuthEmail(cfg, filename)
  validateAuthConfigFields(cfg, filename, warn)
  validateCorsOrigins(cfg, filename)
  validatePublishingConfig(cfg, filename)
  validateSiteConfig(cfg, filename)
  validateStudioAuth(cfg, filename)
  validatePublicEnv(cfg, filename)
  validateBuildPublicEnv(cfg, filename)
  validateRealtime(cfg, filename)
  validatePlatformSettings(cfg, filename)
  validateMcpApp(cfg, filename)
  validateSchedules(cfg, filename)
  validateSiteRebuild(cfg, filename)
  validateIntegrationsConfig(cfg, filename)
  warnUnknownServerKeys(cfg, warn)

  if (!isProjectConfig(cfg)) throw new Error(`${filename}: not a project config`)
  return cfg
}


/**
 * `realtime.channels`, when set, is one of the two modes. A typo such as `"strict"` would otherwise
 * read as "not declared" and leave every undeclared channel open while the config looked locked.
 */
function validateRealtime(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const section = cfg["realtime"]
  if (section === undefined) return
  if (!isJsonObject(section)) throw new Error(`${filename}: realtime must be an object, as in { channels: "declared" }`)
  for (const key of Object.keys(section)) {
    if (key !== "channels" && key !== "recheckSeconds") {
      throw new Error(`${filename}: realtime.${key} is not a setting (channels, recheckSeconds)`)
    }
  }
  const mode = section["channels"]
  if (mode === undefined || mode === "open" || mode === "declared") return
  throw new Error(`${filename}: realtime.channels must be "open" or "declared", got ${JSON.stringify(mode)}`)
}

/**
 * Every key `server` defines. Typed over the section, so a key added to it does not compile until it
 * is listed here and stops being called unknown.
 */
const SERVER_KEYS: { [K in keyof SupatypeProjectConfig["server"]]-?: true } = {
  mode: true,
  port: true,
  postgrestPort: true,
  realtimePort: true,
  public_env: true,
  domain: true,
  tls: true,
}

/** Warned once: a command reads the config more than once. */
const warnedServerKeys = new Set<string>()

/**
 * A key under `server` the config does not define was dropped without a word, so a typo or another
 * product's setting did nothing and nobody was told. Name each one; the next release refuses them.
 */
function warnUnknownServerKeys(cfg: Readonly<Record<string, unknown>>, warn: ConfigWarn): void {
  const server = objectAt(cfg, "server")
  if (server === undefined) return
  const unknown = Object.keys(server).filter((key) => !Object.hasOwn(SERVER_KEYS, key))
  const named = unknown.map((key) => `server.${key}`).join(", ")
  if (unknown.length === 0 || warnedServerKeys.has(named)) return
  warnedServerKeys.add(named)
  warn(
    `${named} ${unknown.length === 1 ? "is not a setting" : "are not settings"} the config defines, so ${unknown.length === 1 ? "it does" : "they do"} nothing. ` +
      "Check the spelling against the server section of the config reference. The next release refuses an unknown server key.",
  )
}

/** `server.public_env`, when set, is a boolean: a string "false" would read as on. */
function validatePublicEnv(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const value = objectAt(cfg, "server")?.["public_env"]
  if (value === undefined || typeof value === "boolean") return
  throw new Error(`${filename}: server.public_env must be true or false, got ${JSON.stringify(value)}`)
}

/**
 * True for `*` or an origin the server will match: an http or https scheme and a host, an optional
 * port, and nothing after it. The server refuses anything else when a list is saved, and a config
 * entry it could never match would only look like an allowed origin.
 */
export function isCorsOriginEntry(entry: string): boolean {
  if (entry === "*") return true
  try {
    const url = new URL(entry)
    const afterScheme = entry.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "")
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== "" &&
      !/[/?#@]/.test(afterScheme)
    )
  } catch {
    return false
  }
}

/** `api.corsOrigins`: an array of origins or `*`, refused when the config is read. */
function validateCorsOrigins(cfg: Record<string, unknown>, filename: string): void {
  const origins = objectAt(cfg, "api")?.["corsOrigins"]
  if (origins === undefined) return
  const bad = Array.isArray(origins)
    ? origins.filter((o) => typeof o !== "string" || !isCorsOriginEntry(o.trim()))
    : [origins]
  if (bad.length > 0) {
    throw new Error(
      `${filename}: api.corsOrigins must be an array of origins (scheme://host[:port]) or "*"; ` +
        `not ${bad.map((b) => JSON.stringify(b)).join(", ")}`,
    )
  }
}

/** A Postgres name Supatype can write anywhere without quoting it (Q1, Q3). */
const PLAIN_SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/

/** Postgres keeps 63 bytes of a name (`NAMEDATALEN` - 1) and cuts the rest. */
const MAX_SCHEMA_NAME_BYTES = 63

/**
 * `schema.pg_schema` and every `schema.api_schemas` entry must be a plain identifier.
 *
 * They are written unquoted in places: the masking labels, `PGRST_DB_SCHEMA`, the search path. A
 * `$` can end a dollar-quoted function body, and a capital or a hyphen means a different schema,
 * or none, wherever the name is not quoted. Refused when the config is read, before anything is
 * generated from it; the engine refuses the same names at its own boundary.
 */
function validateSchemaNames(cfg: Record<string, unknown>, filename: string): void {
  const schema = objectAt(cfg, "schema")
  if (schema === undefined) return
  const pgSchema = schema["pg_schema"]
  const apiSchemas = schema["api_schemas"]
  if (pgSchema !== undefined) assertPlainSchemaName(pgSchema, "schema.pg_schema", filename)
  if (Array.isArray(apiSchemas)) {
    for (const name of apiSchemas) assertPlainSchemaName(name, "schema.api_schemas", filename)
  }
}

function assertPlainSchemaName(name: unknown, key: string, filename: string): void {
  const text = typeof name === "string" ? name.trim() : name
  if (
    typeof text === "string" &&
    PLAIN_SCHEMA_NAME.test(text) &&
    Buffer.byteLength(text, "utf8") <= MAX_SCHEMA_NAME_BYTES
  ) {
    return
  }
  throw new Error(
    `${filename}: ${key} ${JSON.stringify(name)} is not a plain identifier: a schema name must match ` +
      `^[a-z_][a-z0-9_]*$ and be at most ${MAX_SCHEMA_NAME_BYTES} bytes`,
  )
}

/**
 * `cache.provider = "pg_keyspace"` describes how the Postgres this stack
 * starts is configured, so it cannot be honoured against a database Supatype
 * does not manage. Rejected rather than silently falling back to Valkey: a
 * stack that quietly runs the thing you switched away from is worse than one
 * that will not start.
 */
function validateCache(cfg: Record<string, unknown>, filename: string): void {
  const cache = objectAt(cfg, "cache")
  if (!cache) return
  const provider = cache["provider"]
  if (provider !== undefined && provider !== "valkey" && provider !== "pg_keyspace") {
    throw new Error(
      `${filename}: cache.provider must be "valkey" or "pg_keyspace" (got ${JSON.stringify(provider)})`,
    )
  }
  if (provider === "pg_keyspace" && objectAt(cfg, "database")?.["external"]) {
    throw new Error(
      `${filename}: cache.provider = "pg_keyspace" needs the Postgres this stack starts: ` +
        `it is loaded with shared_preload_libraries, which is not something Supatype can set on ` +
        `a database.external one. Use cache.provider = "valkey", or drop database.external.`,
    )
  }
  const prefixes = cache["durablePrefixes"]
  if (prefixes !== undefined) {
    if (!Array.isArray(prefixes) || prefixes.some((p) => typeof p !== "string" || p.length === 0)) {
      throw new Error(`${filename}: cache.durablePrefixes must be an array of non-empty strings`)
    }
    // `,` separates entries and `=` separates a prefix from its tier in
    // pg_keyspace.durability_overrides, so a prefix containing either would be
    // read as two settings. Refused here rather than mangled into the command
    // line, where it would surface as a Postgres that will not start.
    const bad = prefixes.filter(isString).find((p) => p.includes(",") || p.includes("="))
    if (bad) {
      throw new Error(
        `${filename}: cache.durablePrefixes entry ${JSON.stringify(bad)} cannot contain "," or "=": ` +
          `both are separators in pg_keyspace.durability_overrides`,
      )
    }
  }
}

/**
 * Rules for `database.external`, all of them errors rather than precedence.
 *
 * Every one of these is a case where two settings describe the same fact and the stack would have to
 * pick. A silent winner is how you end up with a push that went somewhere other than where the
 * services are reading, which looks like data loss and is not.
 */
function validateExternalDatabase(cfg: Record<string, unknown>, filename: string): void {
  const database = objectAt(cfg, "database")
  const external = database?.["external"]
  if (external === undefined) return

  if (!isJsonObject(external)) {
    throw new Error(`${filename}: database.external must be an object with a url`)
  }

  const url = external["url"]
  if (typeof url !== "string" || url.trim().length === 0) {
    throw new Error(
      `${filename}: database.external.url is required, the Postgres URL every service connects to.\n` +
        "Reading it from the environment keeps the password out of version control:\n" +
        "  database: { external: { url: process.env.DATABASE_URL! } }\n" +
        "The project's .env is loaded before the config module, so DATABASE_URL there is enough.",
    )
  }
  if (!/^postgres(ql)?:\/\//.test(url.trim())) {
    throw new Error(
      `${filename}: database.external.url must be a postgres:// or postgresql:// URL (got "${url.trim()}")`,
    )
  }

  const realtime = external["realtime"]
  if (realtime !== undefined && typeof realtime !== "boolean") {
    throw new Error(`${filename}: database.external.realtime must be true or false`)
  }

  if (database?.["provider"] !== undefined) {
    throw new Error(
      `${filename}: database.provider ("${String(database["provider"])}") and database.external ` +
        "cannot both be set, provider chooses a Postgres for Supatype to run, external says one " +
        "already exists.\n" +
        "Remove database.provider. The runtime stack is still chosen by the top-level `provider`.",
    )
  }

  if (objectAt(cfg, "server")?.["mode"] === "managed") {
    throw new Error(
      `${filename}: database.external is not supported with server.mode "managed", on the cloud ` +
        "path the database is part of what is being provided.\n" +
        "Use an external database with a self-hosted stack (server.mode \"dev\" or \"standalone\").",
    )
  }

  const connection = cfg["connection"]
  if (typeof connection === "string" && connection.trim() !== url.trim()) {
    throw new Error(
      `${filename}: connection and database.external.url are both set and disagree.\n` +
        "database.external.url is what the whole stack uses, CLI commands included, remove " +
        "`connection`.",
    )
  }
}

/**
 * Normalize a config object parsed from JSON (e.g. shorthand `schema: "./x"`).
 */
export function normalizeProjectJson(raw: unknown): unknown {
  if (!isJsonObject(raw)) return raw
  const o = { ...raw }
  const sch = o["schema"]
  if (typeof sch === "string") {
    o["schema"] = {
      path: sch,
      pg_schema: typeof o["pg_schema"] === "string" ? o["pg_schema"] : "public",
    }
    delete o["pg_schema"]
  }
  return o
}
