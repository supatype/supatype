import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs"
import { resolve } from "node:path"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { importModuleAsJson } from "./tsx-runner.js"
import { readEnvFile } from "./env-file.js"
import {
  mergeProjectConfig,
  validateProjectConfig,
  type SupatypeProjectConfig,
} from "./project-config.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"
import { readRenameJournal, withRenameJournal } from "./rename-journal.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { uniqueFileToken } from "./unique-file-token.js"
import { envReference, type EnvReference } from "./auth-providers.js"
import { applyProjectNameOverride } from "./project-name-override.js"
import { info } from "./ui/messages.js"
import { isJsonObject } from "@supatype/shared"
import type { IntegrationDefinition } from "@supatype/types"

/** A config module's default export, as the module printed it. */
interface LoadedConfig {
  value: unknown
}

export type { SupatypeProjectConfig } from "./project-config.js"
export {
  PROJECT_NAME_ENV,
  projectNameInFile,
  registerProjectNameOption,
} from "./project-name-override.js"

/** Canonical project configuration shape (alias for clarity at call sites). */
export type SupatypeConfig = SupatypeProjectConfig

export interface ServiceVersionPin {
  /** Docker image tag to pin this service to (e.g. "v1.2.3"). When set, `self-host upgrade` skips this service. */
  version: string
}

export interface SelfHostConfig {
  /** Production domain (e.g. "api.example.com"). Used by Caddy for HTTPS. */
  domain: string
  /** App service to include in the production stack. */
  app?: {
    /** Path to the app's Dockerfile, relative to the project root. */
    dockerfile: string
    /** Port the app listens on. */
    port: number
  }
  ssl?: {
    /** SSL provider. "caddy" = automatic Let's Encrypt. "none" = bring your own. */
    provider: "caddy" | "none"
    /** Email for Let's Encrypt registration (required when provider = "caddy"). */
    email?: string
  }
  /**
   * Pin specific services to fixed Docker image versions.
   * When a service is pinned, `self-host upgrade` will skip it.
   * Omit a service or set to `undefined` to allow automatic upgrades.
   */
  services?: {
    db?: ServiceVersionPin
    auth?: ServiceVersionPin
    postgrest?: ServiceVersionPin
    kong?: ServiceVersionPin
    caddy?: ServiceVersionPin
    pgbouncer?: ServiceVersionPin
  }
}

export type AppFramework = "nextjs" | "astro" | "vite" | "remix-spa" | "sveltekit" | "nuxt" | "static"

export interface AppConfig {
  /** Framework name. Auto-detected from package.json if not specified. */
  framework?: AppFramework
  /** Path to the app directory (default: "./" or "./apps/web" for monorepos). */
  directory?: string
  /** Build command (inferred from framework if not specified). */
  buildCommand?: string
  /** Output directory (inferred from framework if not specified). */
  outputDirectory?: string
  /** Serve index.html for a missing page (default: true for static sites, Vite and Remix SPA; false for the other frameworks). */
  spa?: boolean
  /** Environment variables to inject during build. */
  env?: Record<string, string>
  /** Custom response headers for the static site. */
  headers?: Record<string, string>
}

/** Identity helper: provides type inference for config files. */
export function defineConfig(config: SupatypeProjectConfig): SupatypeProjectConfig {
  return config
}

/** Identity helper for `integrations/<name>/index.ts`: provides type inference for a definition. */
export function defineIntegration(definition: IntegrationDefinition): IntegrationDefinition {
  return definition
}

/**
 * A config value read from the environment when the stack starts: `env("GITHUB_SECRET")`.
 *
 * It evaluates to the `env(GITHUB_SECRET)` reference Supabase's config.toml uses, not to the value,
 * so the generated compose file names the variable and never holds the secret.
 */
export function env(name: string): EnvReference {
  return envReference(name)
}

const LEGACY_TOML = "supatype.config.toml"

const MAIN_CONFIG_CANDIDATES = [
  "supatype.config.ts",
  "supatype.config.js",
  "supatype.config.mjs",
]

const LOCAL_CONFIG_CANDIDATES = [
  "supatype.local.config.ts",
  "supatype.local.config.js",
  "supatype.local.config.mjs",
]

/** The file names a project's config can have, the local override included. */
export const PROJECT_CONFIG_FILES: readonly string[] = [...MAIN_CONFIG_CANDIDATES, ...LOCAL_CONFIG_CANDIDATES]

/** True when `cwd` holds a project config, whether or not it then loads (a retired one included). */
export function hasProjectConfig(cwd: string): boolean {
  return [...MAIN_CONFIG_CANDIDATES, LEGACY_TOML].some((candidate) => existsSync(resolve(cwd, candidate)))
}

/**
 * Normalize a config object parsed from JSON (e.g. shorthand `schema: "./x"`).
 */
function normalizeProjectJson(raw: unknown): unknown {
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

/**
 * Load project config from `supatype.config.ts` (or .js/.mjs), merged with
 * optional `supatype.local.config.*` (gitignored overrides), then renamed for this run when
 * SUPATYPE_PROJECT_NAME is set (project-name-override.ts).
 *
 * `{ local: false }` leaves the local override out, for the commands that run the project in
 * production: self-host, deploy, and a push to a standalone stack. The override is the developer's
 * (`server.mode: "dev"` for a self-host project), and those commands used to deploy with it.
 */
export function loadConfig(cwd: string = process.cwd(), options: LoadConfigOptions = {}): SupatypeProjectConfig {
  return applyProjectNameOverride(loadConfigFiles(cwd, options.local !== false))
}

export interface LoadConfigOptions {
  /** False to leave `supatype.local.config.*` out, saying so when there is one. */
  local?: boolean
}

/** The file name of the config `cwd` has, if any, the local override left out. */
export function mainConfigFile(cwd: string): string | undefined {
  return MAIN_CONFIG_CANDIDATES.find((name) => existsSync(resolve(cwd, name)))
}

/** The file name of the local override `cwd` has, if any. */
export function localConfigFile(cwd: string): string | undefined {
  return LOCAL_CONFIG_CANDIDATES.find((name) => existsSync(resolve(cwd, name)))
}

function loadConfigFiles(cwd: string, withLocal: boolean): SupatypeProjectConfig {
  if (existsSync(resolve(cwd, LEGACY_TOML))) {
    throw new Error(
      `Found ${LEGACY_TOML}, which is no longer supported.\n` +
        "Move settings into supatype.config.ts (export default { project, database, server, app, versions, … }).\n" +
        "Run `supatype init` in a new folder for a fresh template.",
    )
  }

  const baseRaw = loadFirstTsConfig(cwd, MAIN_CONFIG_CANDIDATES)
  if (baseRaw === null) {
    throw new Error(
      "No supatype.config.ts (or .js/.mjs) found in the current directory.\n" +
        "Run: supatype init",
    )
  }

  const baseNorm = normalizeProjectJson(baseRaw.value)
  const base = validateProjectConfig(baseNorm, "supatype.config.ts")

  if (!withLocal) {
    const skipped = localConfigFile(cwd)
    if (skipped !== undefined) info(`Using supatype.config.ts without ${skipped}: that override is for local development.`)
    return base
  }

  const localRaw = loadFirstTsConfig(cwd, LOCAL_CONFIG_CANDIDATES)
  if (localRaw === null) return base

  // Not an object, it sets nothing; what it does set is validated once merged.
  const localNorm = normalizeProjectJson(localRaw.value)
  const local = isJsonObject(localNorm) ? localNorm : {}
  // Re-validated after merging: the local override can reintroduce a combination the base file was
  // rejected for: `database.provider` beside an inherited `database.external`, say, and merging
  // has no opinion about that.
  return validateProjectConfig(
    mergeProjectConfig(base, local),
    "supatype.local.config.ts (merged with supatype.config.ts)",
  )
}

/**
 * Environment for the child process that imports the config module.
 *
 * `supatype.config.ts` is TypeScript, so the natural way to keep a database password out of version
 * control is `process.env.DATABASE_URL`: which only works if the project's `.env` is visible to the
 * process doing the import. A real environment variable still wins over the file, matching how every
 * other dotenv reader behaves and how Compose itself resolves the same names.
 */
function configLoadEnv(cwd: string): NodeJS.ProcessEnv {
  return { ...readEnvFile(cwd), ...process.env }
}

/**
 * A config file exists but could not be evaluated.
 *
 * Distinct from absence on purpose. Six call sites catch config loading so the CLI still works
 * outside a project, and while they treated both cases the same, a config that failed to load
 * looked exactly like no config at all. That is how a standalone binary that could not read any
 * config shipped in v0.1.9 and still appeared to function: `status` printed a stack of stopped
 * services, and `db check` fell back to DATABASE_URL from .env and reported a connection error.
 * Those call sites should swallow absence and re-throw this.
 */
export class ConfigLoadError extends Error {
  readonly configPath: string

  constructor(configPath: string, detail: string) {
    super(`Failed to load ${configPath}:\n${detail}`)
    this.name = "ConfigLoadError"
    this.configPath = configPath
  }
}

/**
 * Re-throw a config that exists but could not be read; swallow anything else.
 *
 * For the call sites that catch config loading so the CLI still works outside a project. They
 * want to ignore absence, not breakage, and treating the two alike is what let a standalone
 * binary that could read no config at all still look like it was working.
 */
export function rethrowIfConfigBroken(err: unknown): void {
  if (err instanceof ConfigLoadError) throw err
}

function loadFirstTsConfig(
  cwd: string,
  candidates: string[],
): LoadedConfig | null {
  for (const candidate of candidates) {
    const configPath = resolve(cwd, candidate)
    if (!existsSync(configPath)) continue

    const urlPath = "file:///" + configPath.replace(/\\/g, "/")
    const result = importModuleAsJson(urlPath, { cwd, env: configLoadEnv(cwd) })
    if (result.exitCode === 0) {
      return { value: JSON.parse(result.stdout) }
    }

    const failure = result.stderr || result.stdout
    if (!shouldStripCliImportOnLoadFailure(failure)) {
      throw new ConfigLoadError(candidate, failure)
    }

    const fallback = loadTsConfigWithoutCliImport(configPath, cwd)
    if (fallback !== null) return fallback
    throw new ConfigLoadError(candidate, failure)
  }
  return null
}

/** When @supatype/cli is not installed yet (e.g. during `supatype init`), strip its import. */
function shouldStripCliImportOnLoadFailure(failure: string): boolean {
  if (failure.includes("ERR_PACKAGE_PATH_NOT_EXPORTED")) return true
  if (!failure.includes("@supatype/cli")) return false
  return (
    failure.includes("ERR_MODULE_NOT_FOUND") ||
    failure.includes("MODULE_NOT_FOUND") ||
    failure.includes("Cannot find module '@supatype/cli'") ||
    failure.includes('Cannot find package \'@supatype/cli\'')
  )
}

/** A value import from @supatype/cli that names `defineConfig` or `env`, the two a config uses. */
const CLI_VALUE_IMPORT = /^import\s+\{[^}]*\b(?:defineConfig|env)\b[^}]*\}\s+from\s+["']@supatype\/cli["'];?\s*$/gm

function loadTsConfigWithoutCliImport(
  configPath: string,
  cwd: string,
): LoadedConfig | null {
  const original = readFileSync(configPath, "utf8")
  const patched = original
    .replace(/^import\s+type\s+\{[^}]*\}\s+from\s+["']@supatype\/cli["'];?\s*$/gm, "")
    .replace(CLI_VALUE_IMPORT, "")

  // If the file didn't import from @supatype/cli, this fallback won't help.
  if (patched === original) return null

  const tmpPath = join(tmpdir(), `supatype-config-fallback-${uniqueFileToken()}.mts`)
  // Stand-ins for what the stripped import provided, and only those: a config with its own `env`
  // binding would otherwise fail to compile on a second declaration.
  const importedNames = [...original.matchAll(CLI_VALUE_IMPORT)].map((m) => m[0]).join(" ")
  const envShim = /\benv\b/.test(importedNames) ? "const env = (name) => `env(${name})`\n" : ""
  const wrapper = `const defineConfig = (config) => config\n${envShim}${patched}`
  // The config can hold credentials, and the system temp directory is shared: this user's only,
  // and never written through a name that already exists.
  writeFileSync(tmpPath, wrapper, { encoding: "utf8", mode: 0o600, flag: "wx" })
  try {
    const urlPath = "file:///" + tmpPath.replace(/\\/g, "/")
    const result = importModuleAsJson(urlPath, { cwd, env: configLoadEnv(cwd) })
    if (result.exitCode !== 0) return null
    return { value: JSON.parse(result.stdout) }
  } finally {
    try {
      unlinkSync(tmpPath)
    } catch {
      // ignore cleanup errors
    }
  }
}

/**
 * Load schema AST by evaluating the user's schema entry point via tsx, carrying the project's
 * rename journal (`supatype/renames.json`): every schema the CLI builds replays the renames recorded
 * there, so every environment renames rather than drops.
 */
export function loadSchemaAst(
  schemaPath: string,
  cwd: string = process.cwd(),
): ExtractedSchemaAstV2 {
  const extracted = extractSchemaAstFromTypes(schemaPath, cwd)
  if (extracted !== null) return withRenameJournal(extracted, readRenameJournal(cwd))

  const absPath = resolve(cwd, schemaPath)
  if (!existsSync(absPath)) {
    throw new Error(`Schema file not found: ${absPath}`)
  }

  throw new Error(
    "Runtime model() schemas are no longer supported.\n" +
      `Could not extract type-based models from: ${absPath}\n` +
      "Migrate this file to @supatype/types Model<> definitions (or run `supatype migrate-from-v1`).",
  )
}
