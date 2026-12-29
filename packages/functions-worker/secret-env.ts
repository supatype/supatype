/**
 * Per-function env files and the snapshots the launcher and the worker share.
 *
 * The worker reads these files before it imports any handler, keeps their values in the main
 * thread only, and makes the files unreadable to function code (a static deny in the image and CLI,
 * or a permission revocation when the read grant is scoped, as on Cloud). The launcher reads the
 * per-function files before starting the worker, because a static deny applies to the supervisor
 * too, and passes their raw contents in one startup value that the worker deletes before loading
 * handlers.
 */
import { parseEnvText } from "./dotenv.ts"

export interface FunctionEnvSnapshot {
  /** Raw `.env.<name>.local` text by normalized path. */
  dotenv?: Record<string, string>
  /** Raw `fn.<name>.json` text by normalized path. */
  managed?: Record<string, string>
  /** Raw service-role key file contents. */
  serviceRoleKey?: string
}

export interface RouteEntry {
  name: string
  entrypoint: string
}

export interface FunctionRoutesSnapshot {
  functions?: RouteEntry[]
  hooks?: RouteEntry[]
}

/** Parses the launcher's route list; empty when absent or malformed. */
export function parseRouteSnapshotText(text: string | undefined): FunctionRoutesSnapshot {
  if (text === undefined || text.trim() === "") return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
  const out: FunctionRoutesSnapshot = {}
  const record = parsed as Record<string, unknown>
  for (const key of ["functions", "hooks"] as const) {
    const value = record[key]
    if (!Array.isArray(value)) continue
    const routes: RouteEntry[] = []
    for (const entry of value) {
      if (typeof entry !== "object" || entry === null) continue
      if (!("name" in entry) || !("entrypoint" in entry)) continue
      if (typeof entry.name !== "string" || typeof entry.entrypoint !== "string") continue
      routes.push({ name: entry.name, entrypoint: entry.entrypoint })
    }
    out[key] = routes
  }
  return out
}

/** The form snapshot keys and permission checks use: forward slashes, no trailing separator. */
export function snapshotPath(path: string): string {
  const normalized = path.replaceAll("\\", "/")
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized
}

function trimTrailing(path: string): string {
  return path.replace(/[\\/]+$/, "")
}

function roots(env: (name: string) => string | undefined): { functions: string; hooks: string } {
  const functions = trimTrailing((env("SUPATYPE_FUNCTIONS_ROOT") ?? env("SUPATYPE_DENO_FUNCTIONS_DIR") ?? "").trim())
  const hooks = trimTrailing((env("SUPATYPE_HOOKS_ROOT") ?? "").trim())
  return { functions, hooks }
}

/** The root `scopedEnvForFunction` reads `.env.<name>.local` from: functions root, else hooks root. */
export function normalizedFunctionsDir(env: (name: string) => string | undefined): string {
  const { functions, hooks } = roots(env)
  return functions || hooks
}

/** The directory of the managed env file, or "" when there is none. */
export function managedEnvDir(managedEnvPath: string): string {
  const slash = Math.max(managedEnvPath.lastIndexOf("/"), managedEnvPath.lastIndexOf("\\"))
  return slash < 0 ? "" : managedEnvPath.slice(0, slash)
}

/** The file of one function's own managed values, `fn.<name>.json` beside the managed file. */
export function functionManagedEnvPath(managedEnvPath: string, fnName: string): string {
  if (!managedEnvPath || !/^[A-Za-z0-9_-]+$/.test(fnName)) return ""
  const slash = Math.max(managedEnvPath.lastIndexOf("/"), managedEnvPath.lastIndexOf("\\"))
  return `${managedEnvPath.slice(0, slash + 1)}fn.${fnName}.json`
}

/** Whether `name` is one function's `.env.<name>.local`, not the shared `.env.local`. */
export function isFunctionDotenvFile(name: string): boolean {
  return name.startsWith(".env.") && name.endsWith(".local") && name !== ".env.local"
}

/** Whether `name` is one function's managed file, `fn.<name>.json`. */
export function isFunctionManagedFile(name: string): boolean {
  return name.startsWith("fn.") && name.endsWith(".json") && name.length > "fn..json".length
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path)
  } catch {
    return undefined
  }
}

async function entryNames(dir: string): Promise<string[]> {
  try {
    const entries = await Array.fromAsync(Deno.readDir(dir))
    return entries.map((entry) => entry.name)
  } catch {
    return []
  }
}

async function readMatching(dir: string, accept: (name: string) => boolean): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  if (dir === "") return found
  for (const name of await entryNames(dir)) {
    if (!accept(name)) continue
    const path = `${dir}/${name}`
    const text = await readOptional(path)
    if (text !== undefined) found[snapshotPath(path)] = text
  }
  return found
}

/**
 * Reads the per-function files currently on disk into raw snapshot maps. Missing and unreadable
 * files are skipped: when the launcher supplied the snapshot, a static deny makes them unreadable to
 * this process too.
 */
export async function collectFunctionEnvSnapshot(
  env: (name: string) => string | undefined,
  options: { functionsDir?: string; managedDir?: string; includeServiceRoleKey?: boolean } = {},
): Promise<FunctionEnvSnapshot> {
  const snapshot: FunctionEnvSnapshot = {}
  const functionsDir = options.functionsDir ?? normalizedFunctionsDir(env)
  const dotenv = await readMatching(trimTrailing(functionsDir), isFunctionDotenvFile)
  if (Object.keys(dotenv).length > 0) snapshot.dotenv = dotenv
  const managedDir = options.managedDir ?? managedEnvDir((env("SUPATYPE_FUNCTION_ENV_FILE") ?? "").trim())
  const managed = await readMatching(managedDir, isFunctionManagedFile)
  if (Object.keys(managed).length > 0) snapshot.managed = managed
  if (options.includeServiceRoleKey) {
    const keyFile = (env("SUPATYPE_SERVICE_ROLE_KEY_FILE") ?? "").trim()
    const key = keyFile === "" ? undefined : await readOptional(keyFile)
    if (key !== undefined) snapshot.serviceRoleKey = key
  }
  return snapshot
}

/** Parses the contents of a `fn.<name>.json` managed env file; anything but string values is ignored. */
export function parseManagedEnvText(text: string): Record<string, string> {
  if (text === "") return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
  return Object.fromEntries(
    Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  )
}

/** Parses the launcher's startup snapshot; malformed input throws rather than silently dropping secrets. */
export function parseEnvSnapshotText(text: string): FunctionEnvSnapshot {
  if (text.trim() === "") return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error("SUPATYPE_FUNCTION_ENV_SNAPSHOT is not valid JSON")
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("SUPATYPE_FUNCTION_ENV_SNAPSHOT is not an object")
  }
  const out: FunctionEnvSnapshot = {}
  const record = parsed as Record<string, unknown>
  for (const key of ["dotenv", "managed"] as const) {
    const value = record[key]
    if (value === undefined) continue
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`SUPATYPE_FUNCTION_ENV_SNAPSHOT.${key} is not an object`)
    }
    const entries = Object.entries(value)
    if (entries.some(([, entry]) => typeof entry !== "string")) {
      throw new Error(`SUPATYPE_FUNCTION_ENV_SNAPSHOT.${key} has a non-string value`)
    }
    out[key] = Object.fromEntries(entries as [string, string][])
  }
  if (record.serviceRoleKey !== undefined) {
    if (typeof record.serviceRoleKey !== "string") throw new Error("SUPATYPE_FUNCTION_ENV_SNAPSHOT.serviceRoleKey is not a string")
    out.serviceRoleKey = record.serviceRoleKey
  }
  return out
}

/** Merges two snapshots, with `overlay` winning per path. */
export function mergeEnvSnapshots(base: FunctionEnvSnapshot, overlay: FunctionEnvSnapshot): FunctionEnvSnapshot {
  const out: FunctionEnvSnapshot = {}
  const dotenv = { ...(base.dotenv ?? {}), ...(overlay.dotenv ?? {}) }
  const managed = { ...(base.managed ?? {}), ...(overlay.managed ?? {}) }
  if (Object.keys(dotenv).length > 0) out.dotenv = dotenv
  if (Object.keys(managed).length > 0) out.managed = managed
  if (overlay.serviceRoleKey !== undefined) out.serviceRoleKey = overlay.serviceRoleKey
  else if (base.serviceRoleKey !== undefined) out.serviceRoleKey = base.serviceRoleKey
  return out
}

/** The merged env for one function, given its raw `.env` and managed JSON texts. */
export function parseFunctionEnv(
  dotenvText: string | undefined,
  managedText: string | undefined,
): Record<string, string> {
  return { ...(dotenvText === undefined ? {} : parseEnvText(dotenvText)), ...parseManagedEnvText(managedText ?? "") }
}
