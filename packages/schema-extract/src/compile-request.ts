/**
 * What Cloud's compile Job is asked, and what it answers (contract: Phase 15.8 phase 1).
 *
 * The request arrives as JSON on stdin from a process Cloud controls, but the files in it are what an
 * agent wrote, so every field is read as untrusted.
 */
import { posix } from "node:path"
import { isJsonObject, isShape, isString, type Guard } from "@supatype/shared"

/** One file of the schema tree an agent sent. `path` is relative to the schema root, `/` separated. */
export interface SentFile {
  path: string
  content: string
}

/** Where the project config is among the sent files, when the request wants it read. */
export interface ConfigRequest {
  /** A clean relative `/` path to `supatype.config.ts` (or .js, .mjs), one of `files`. */
  path: string
}

export interface CompileRequest {
  /** The schema entry file, one of `files`. */
  entry: string
  files: SentFile[]
  /** The rename journal (`supatype/renames.json` as parsed JSON), or null/absent for none. */
  renames?: unknown
  /** Print the generated client beside the AST. An image from before this ignores it. */
  generate?: boolean
}

/** A request for `models.ts` alone: the engine's admin document for an AST the control plane already has. */
export interface ModelsRequest {
  modelsOnly: true
  models: { admin: Record<string, unknown>; ast: Record<string, unknown> }
}

/** The answer to a {@link ModelsRequest}. */
export type ModelsOutcome = { ok: true; modelsOnly: true; models: string }

/**
 * A request with no entry: only the project config is read, because the entry comes from its `schema`
 * path. The config is never read in the same run as a compile: evaluating it runs the repo's code,
 * and a compile prints the AST the control plane stores.
 */
export interface ConfigOnlyRequest {
  configOnly: true
  files: SentFile[]
  config: ConfigRequest
}

export interface Diagnostic {
  file: string
  line: number
  message: string
}

/** The pieces of a `POST /hooks/deploy` body the schema decides (see manifest-maps.ts). */
export interface HookDeployShape {
  map: unknown
  validators: unknown
  cache: unknown
  tables: unknown
  models: unknown
  mcp_app: unknown
  schedules: unknown
  function_cors: unknown
  handlerNames: string[]
}

export type CompileRefusal = "compile_failed" | "config_refused"

/**
 * What reading the project config came to: the validated config as plain JSON, or why there is none.
 * Only a config-only request is answered with it; a compile never carries either key.
 */
export type ConfigAnswer = { config: Record<string, unknown> } | { config_error: string }

/** The answer to a config-only request: the config or why there is none, and no schema parts. */
export type ConfigOnlyOutcome = { ok: true; configOnly: true } & ConfigAnswer

/** Everything one feature package brings, for the control plane to deploy with the schema. */
export interface CompiledPackage {
  name: string
  version: string
  /** Handler name to its one-module source, as are the next two. Each may import the adapter beside it. */
  hooks: Record<string, string>
  functions: Record<string, string>
  /** Hooks written once, which are the project's own from then on. */
  starters: Record<string, string>
  /** The functions that run with the service role key. */
  serviceRole: string[]
  /** Compiled definitions, as the CLI sends them in `integrations`. */
  integrations: Record<string, object>
}

/**
 * On success `reachedFiles` is the sorted `/` paths of the sent files the entry reached through imports
 * (and `sqlFile` references), the entry included. A sent file that is not reached is never stored.
 * `packages` is there only when the schema uses a feature package, and `hooksAdapter` with it: the project's
 * typed hooks module, as a push from the CLI sends it, which the package's handlers import.
 */
export type CompileOutcome =
  | { ok: true; ast: unknown; hookDeploy: HookDeployShape; warnings: string[]; compilerVersion: string; reachedFiles: string[]; client?: string; packages?: CompiledPackage[]; hooksAdapter?: string }
  | { ok: false; error: CompileRefusal; message: string; diagnostics: Diagnostic[] }

/**
 * The outcome as the one line the compile prints. Every character outside printable ASCII is written
 * as a \u escape, so the line is the same bytes whatever splits or decodes the log on its way: a
 * multi-byte character cut between two reads would otherwise change the customer's text in the result.
 */
export function resultLine(outcome: CompileOutcome | ConfigOnlyOutcome | ModelsOutcome): string {
  return JSON.stringify(outcome).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

/** A refusal with one diagnostic, or none when the problem is not in a file. */
export function refusal(error: CompileRefusal, message: string, diagnostics: Diagnostic[] = []): CompileOutcome {
  return { ok: false, error, message, diagnostics }
}

const isSentFile: Guard<SentFile> = isShape({ path: isString, content: isString })

/** `path` as a clean relative `/` path inside the sent files, or undefined when it is not one. */
export function cleanSentPath(path: string): string | undefined {
  if (path === "" || path.includes("\\") || path.includes("\0") || path.startsWith("/")) return undefined
  const normal = posix.normalize(path)
  return normal === ".." || normal.startsWith("../") || normal === "." ? undefined : normal
}

/** The names the project config can have, the same three the CLI reads. */
const CONFIG_FILE_NAME = /^supatype\.config\.(ts|js|mjs)$/

/** The `config` of a request, or a refusal when it is not a clean path to a config file. */
function parseConfigRequest(value: unknown): ConfigRequest | CompileOutcome {
  const given = isJsonObject(value) ? value["path"] : undefined
  const path = isString(given) ? cleanSentPath(given) : undefined
  if (path === undefined || path !== given || !CONFIG_FILE_NAME.test(posix.basename(path))) {
    return refusal("compile_failed", "The compile request's config.path must be a relative '/' path to a supatype.config.ts, .js or .mjs among the files, with no '..'")
  }
  return { path }
}

/** The `models` of a request, which has no entry and no config. */
function parseModelsRequest(value: unknown): ModelsRequest | CompileOutcome {
  const admin = isJsonObject(value) ? value["admin"] : undefined
  const ast = isJsonObject(value) ? value["ast"] : undefined
  if (!isJsonObject(admin) || !isJsonObject(ast)) return refusal("compile_failed", "The compile request's models must hold an admin document and an ast")
  return { modelsOnly: true, models: { admin, ast } }
}

/** The request in `raw`, or a refusal saying what is wrong with it. */
export function parseCompileRequest(raw: unknown): CompileRequest | ConfigOnlyRequest | ModelsRequest | CompileOutcome {
  if (!isJsonObject(raw)) return refusal("compile_failed", "The compile request is not a JSON object")
  const { entry, files, renames, config, generate, models } = raw
  if (models !== undefined && entry === undefined && config === undefined) return parseModelsRequest(models)
  if (entry === undefined && config === undefined) return refusal("compile_failed", "The compile request has no entry")
  if (entry !== undefined && (typeof entry !== "string" || entry === "")) return refusal("compile_failed", "The compile request has no entry")
  if (!Array.isArray(files) || !files.every(isSentFile)) {
    return refusal("compile_failed", "The compile request's files must be a list of { path, content }")
  }
  const configRequest = config === undefined ? undefined : parseConfigRequest(config)
  if (configRequest !== undefined && isOutcome(configRequest)) return configRequest
  if (entry !== undefined && configRequest !== undefined) {
    return refusal("compile_failed", "A config cannot be read in a compile: send the config on its own, as a config-only request (no entry)")
  }
  if (entry === undefined && configRequest !== undefined) return { configOnly: true, files, config: configRequest }
  if (typeof entry !== "string") return refusal("compile_failed", "The compile request has no entry")
  return { entry, files, ...(renames !== undefined && { renames }), ...(generate === true && { generate }) }
}

/** True when `value` is a compile outcome rather than the `T` it was being made into. */
export function isOutcome<T extends object>(value: T | CompileOutcome): value is CompileOutcome {
  return "ok" in value
}
